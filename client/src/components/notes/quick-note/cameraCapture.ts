import { applyBoothFilm, type BoothFilmId } from './photoBoothDesign';
/** Bounds are shared by capture and Note insertion. Keeping each axis below
 * 3840px allows the existing safe raster passthrough, avoiding a second encode. */
export const CAMERA_MAX_EDGE = 3839;
export const CAMERA_MAX_PIXELS = 10_000_000;
export const CAMERA_MAX_BYTES = 15 * 1024 * 1024;
export const CAMERA_SHARPEN_MAX_PIXELS = 4_200_000;
const MAX_STILL_DECODE_PIXELS = 24_000_000;
const STILL_CAPTURE_TIMEOUT_MS = 8000;

export interface CameraSize { width: number; height: number; }
export interface CameraRect extends CameraSize { left: number; top: number; }

const positive = (value: number) => Number.isFinite(value) && value > 0;

/** Exact object-fit: contain geometry, including portrait/landscape letterboxes. */
export function getContainedCameraRect(source: CameraSize, stage: CameraSize): CameraRect | null {
  if (![source.width, source.height, stage.width, stage.height].every(positive)) return null;
  const ratio = Math.min(stage.width / source.width, stage.height / source.height);
  const width = Math.min(stage.width, source.width * ratio);
  const height = Math.min(stage.height, source.height * ratio);
  return { left: (stage.width - width) / 2, top: (stage.height - height) / 2, width, height };
}

/** Never upscale. Bound both axes and total pixels for one canvas allocation. */
export function getBoundedCameraSize(width: number, height: number, maxPixels = CAMERA_MAX_PIXELS): CameraSize {
  if (!positive(width) || !positive(height)) throw new Error('Invalid camera dimensions');
  const ratio = Math.min(1, CAMERA_MAX_EDGE / width, CAMERA_MAX_EDGE / height, Math.sqrt(Math.min(CAMERA_MAX_PIXELS,Math.max(1,maxPixels)) / (width * height)));
  return { width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) };
}

/** If a still is the same orientation but a slightly different sensor ratio,
 * center-crop to the guide's preview framing. Inverted orientation is unsafe. */
export function getStillCameraCrop(photo: CameraSize, preview: CameraSize): CameraRect | null {
  if (![photo.width, photo.height, preview.width, preview.height].every(positive)) return null;
  const photoAspect = photo.width / photo.height;
  const previewAspect = preview.width / preview.height;
  if ((photoAspect > 1.1 && previewAspect < 0.9) || (photoAspect < 0.9 && previewAspect > 1.1)) return null;
  // Treat tiny sensor ratios caused by a pixel or two of alignment as equal.
  if (Math.abs(photoAspect / previewAspect - 1) <= 0.012) {
    return { left: 0, top: 0, width: photo.width, height: photo.height };
  }
  const width = Math.min(photo.width, photo.height * previewAspect);
  const height = Math.min(photo.height, photo.width / previewAspect);
  return { left: (photo.width - width) / 2, top: (photo.height - height) / 2, width, height };
}

export function isCameraMirror(track: MediaStreamTrack, requested: 'user' | 'environment'): boolean {
  try {
    const facing = track.getSettings?.().facingMode;
    if (facing === 'user' || facing === 'environment') return facing === 'user';
  } catch { /* use requested facing only when device does not disclose it */ }
  return requested === 'user';
}

type TorchConstraint = MediaTrackConstraintSet & { torch?: boolean };
type TorchConstraints = Omit<MediaTrackConstraints, 'advanced'> & { torch?: boolean; advanced?: TorchConstraint[] };
type TorchSettings = MediaTrackSettings & { torch?: boolean };
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean | boolean[] };

export function canUseCameraTorch(track: MediaStreamTrack | null): boolean {
  try {
    if (!track || typeof track.applyConstraints !== 'function') return false;
    const capability = (track.getCapabilities?.() as TorchCapabilities | undefined)?.torch;
    return capability === true || (Array.isArray(capability) && capability.includes(true));
  } catch {
    return false;
  }
}

/** Some browsers silently ignore an advanced constraint. Only report active
 * torch when actual track settings confirm it; never claim a fake flash. */
export async function setCameraTorch(track: MediaStreamTrack, enabled: boolean): Promise<void> {
  if (!canUseCameraTorch(track) || track.readyState === 'ended') throw new Error('Torch unavailable');
  const constraints = (track.getConstraints?.() || {}) as TorchConstraints;
  const { torch: _previousTorch, advanced = [], ...rest } = constraints;
  const preservedAdvanced = advanced.map(({ torch: _discardTorch, ...entry }) => entry)
    .filter((entry) => Object.keys(entry).length > 0);
  await track.applyConstraints({
    ...rest,
    advanced: [...preservedAdvanced, { torch: enabled }],
  } as TorchConstraints);
  const applied = (track.getSettings?.() as TorchSettings | undefined)?.torch;
  if (applied !== enabled && !(enabled === false && applied === undefined)) {
    throw new Error('Torch state could not be confirmed');
  }
}

/** Best effort light release, then immediately release the physical device.
 * Track.stop() must not wait on an unresponsive hardware constraint promise. */
export function releaseCameraStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() || []) {
    try {
      if ((track.getSettings?.() as TorchSettings | undefined)?.torch === true) {
        void setCameraTorch(track, false).catch(() => {});
      }
    } catch { /* always stop */ }
    try { track.stop(); } catch { /* already ended */ }
  }
}

type PhotoRange = { min: number; max: number };
type CameraPhotoCapabilities = { imageWidth?: PhotoRange; imageHeight?: PhotoRange; fillLightMode?: string[] };
export interface CameraPhotoSettings { imageWidth: number; imageHeight: number; fillLightMode?: 'flash' | 'off'; }
interface CameraImageCapture {
  getPhotoCapabilities?: () => Promise<CameraPhotoCapabilities>;
  takePhoto: (settings?: CameraPhotoSettings) => Promise<Blob>;
}
export interface StillCameraPlan {
  capture: CameraImageCapture;
  capabilities: CameraPhotoCapabilities;
  canFlash: boolean;
}

function isPhotoRange(value: PhotoRange | undefined): value is PhotoRange {
  return !!value && positive(value.min) && positive(value.max) && value.max >= value.min;
}

/** Use native still capture only with bounded, reported photo capability
 * ranges. Browsers without ImageCapture simply use their native video frame. */
export async function inspectStillCamera(track: MediaStreamTrack): Promise<StillCameraPlan | null> {
  try {
    const Ctor = (globalThis as unknown as { ImageCapture?: new (track: MediaStreamTrack) => CameraImageCapture }).ImageCapture;
    if (!Ctor || track.readyState === 'ended') return null;
    const capture = new Ctor(track);
    if (!capture.getPhotoCapabilities || typeof capture.takePhoto !== 'function') return null;
    const capabilities = await capture.getPhotoCapabilities();
    if (!isPhotoRange(capabilities.imageWidth) || !isPhotoRange(capabilities.imageHeight) ||
        capabilities.imageWidth.min > CAMERA_MAX_EDGE || capabilities.imageHeight.min > CAMERA_MAX_EDGE ||
        capabilities.imageWidth.min * capabilities.imageHeight.min > CAMERA_MAX_PIXELS) return null;
    return { capture, capabilities, canFlash: capabilities.fillLightMode?.includes('flash') === true };
  } catch {
    return null;
  }
}

/** Request the largest bounded still consistent with preview aspect. Actual
 * returned dimensions are checked again because discrete camera sizes may differ. */
export function createCameraPhotoSettings(plan: StillCameraPlan, preview: CameraSize, flash: boolean): CameraPhotoSettings | null {
  const { imageWidth: width, imageHeight: height, fillLightMode } = plan.capabilities;
  if (!isPhotoRange(width) || !isPhotoRange(height) || !positive(preview.width) || !positive(preview.height) || (flash && !plan.canFlash)) return null;
  const aspect = preview.width / preview.height;
  const requestedWidth = Math.min(width.max, height.max * aspect, CAMERA_MAX_EDGE, CAMERA_MAX_EDGE * aspect, Math.sqrt(CAMERA_MAX_PIXELS * aspect));
  const imageWidth = Math.max(width.min, Math.floor(requestedWidth));
  const imageHeight = Math.max(height.min, Math.floor(imageWidth / aspect));
  if (imageWidth > Math.min(width.max, CAMERA_MAX_EDGE) || imageHeight > Math.min(height.max, CAMERA_MAX_EDGE) || imageWidth * imageHeight > CAMERA_MAX_PIXELS) return null;
  return { imageWidth, imageHeight, ...(flash ? { fillLightMode: 'flash' as const } : fillLightMode?.includes('off') ? { fillLightMode: 'off' as const } : {}) };
}

/** A restrained local luminance-edge boost, not AI restoration. Alpha and
 * chroma are preserved (apart from ordinary RGB endpoint clipping). Flat and
 * tiny-noise regions are untouched; the maximum delta per channel is 10/255. */
export function applyMildCameraSharpen(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 3 || height < 3 || width * height > CAMERA_SHARPEN_MAX_PIXELS || data.length !== width * height * 4) return false;
  const rowBytes = width * 4;
  let previous = data.slice(0, rowBytes);
  let current = data.slice(rowBytes, rowBytes * 2);
  const luma = (row: Uint8ClampedArray, i: number) => (row[i] * 77 + row[i + 1] * 150 + row[i + 2] * 29) / 256;
  for (let y = 1; y < height - 1; y += 1) {
    const next = data.slice((y + 1) * rowBytes, (y + 2) * rowBytes);
    for (let x = 1; x < width - 1; x += 1) {
      const i = x * 4;
      if (current[i + 3] !== 255) continue;
      const center = luma(current, i);
      const detail = center - (luma(previous, i) + luma(next, i) + luma(current, i - 4) + luma(current, i + 4)) / 4;
      if (Math.abs(detail) < 4) continue;
      const delta = Math.max(-10, Math.min(10, Math.round(detail * 0.22)));
      const offset = y * rowBytes + i;
      data[offset] = current[i] + delta;
      data[offset + 1] = current[i + 1] + delta;
      data[offset + 2] = current[i + 2] + delta;
    }
    previous = current;
    current = next;
  }
  return true;
}

export interface CameraCaptureResult extends CameraSize {
  blob: Blob;
  source: 'still' | 'video';
  sharpened: boolean;
  denoised?: boolean;
  notice?: string;
}

const isCurrentOrThrow = (isCurrent: () => boolean) => {
  if (!isCurrent()) throw new DOMException('Camera capture cancelled', 'AbortError');
};

const toJpegBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => {
    let settled=false;
    const timer=setTimeout(()=>{if(!settled){settled=true;reject(new Error('Camera encoding timed out'));}},8000);
    try {
      canvas.toBlob((blob) => {
        if(settled)return;
        settled=true;clearTimeout(timer);
        if (blob?.type === 'image/jpeg' && blob.size > 0) resolve(blob);
        else reject(new Error('Unable to encode camera frame'));
      }, 'image/jpeg', quality);
    }catch(error){settled=true;clearTimeout(timer);reject(error);}
  });

type CameraFrameEvidence = {
  marker: number;
  mediaTime?: number;
  presented?: number;
};
const lastCameraFrameEvidence = new WeakMap<HTMLVideoElement, CameraFrameEvidence>();
const finiteFrameValue = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** Playback counters are optional. Prefer actually presented/decoded frames
 * when exposed, but don't mistake a zero-only implementation for evidence. */
function readCameraFrameCount(video: HTMLVideoElement): number | undefined {
  try {
    const quality = video.getVideoPlaybackQuality?.();
    const total = finiteFrameValue(quality?.totalVideoFrames);
    const dropped = finiteFrameValue(quality?.droppedVideoFrames);
    if (total !== undefined && dropped !== undefined && total > dropped) return total - dropped;
  } catch { /* Safari versions may expose a throwing implementation. */ }
  try {
    const decoded = finiteFrameValue((video as HTMLVideoElement & { webkitDecodedFrameCount?: number }).webkitDecodedFrameCount);
    return decoded && decoded > 0 ? decoded : undefined;
  } catch { return undefined; }
}

/** Capture only a newly presented live frame. Safari can expose
 * requestVideoFrameCallback while callbacks stop firing or media timestamps
 * repeat. Run a delayed bounded fallback even when that API exists. Compare
 * each clock only against its OWN previous values: video.currentTime and
 * callback mediaTime may differ in origin/precision on MediaStream elements.
 * No wall-clock or fabricated frame time is accepted as evidence. */
export function waitForFreshCameraFrame(video: HTMLVideoElement, signal: AbortSignal, lastTime = -Infinity, timeoutMs = 3500): Promise<number> {
  return new Promise((resolve,reject)=>{
    let done=false, handle:number|null=null, poll:ReturnType<typeof setTimeout>|null=null;
    const prior=lastCameraFrameEvidence.get(video);
    const previous=Number.isFinite(lastTime) && prior?.marker===lastTime ? prior : undefined;
    // Explicit -Infinity starts a new camera session and resets evidence.
    if (!Number.isFinite(lastTime)) lastCameraFrameEvidence.delete(video);
    let initialClock=finiteFrameValue(video.currentTime);
    let initialCount=readCameraFrameCount(video);
    let observedMedia=previous?.mediaTime ?? (previous ? undefined : finiteFrameValue(lastTime));
    let observedPresented=previous?.presented;
    let probe: HTMLCanvasElement | null=null, sample: Uint8ClampedArray | undefined;
    let probeDisabled=false, pollingTicks=0;
    const probeStart=Date.now()+900;
    // A tiny optional local pixel probe is the final fallback for WebKit
    // versions where both counters and media clock can freeze while the live
    // preview still visibly changes. Keep no full-resolution frame or data URI.
    const sampleChanged=()=>{
      if(probeDisabled || typeof document==='undefined')return false;
      try{
        if(!probe){probe=document.createElement('canvas');probe.width=16;probe.height=12;}
        const ctx=probe.getContext('2d',{willReadFrequently:true});
        if(!ctx){probeDisabled=true;return false;}
        ctx.drawImage(video,0,0,16,12);
        const next=ctx.getImageData(0,0,16,12).data;
        let differences=0;
        if(sample && sample.length===next.length){
          for(let i=0;i<next.length;i+=4){
            if(Math.abs(next[i]-sample[i])+Math.abs(next[i+1]-sample[i+1])+Math.abs(next[i+2]-sample[i+2])>=6)differences++;
          }
        }
        sample=next;
        // A difference in at least three downsampled pixels is actual visual
        // evidence rather than a timestamp assertion or single-pixel jitter.
        return differences>=3;
      }catch{probeDisabled=true;return false;}
    };
    const ready=()=>video.readyState>=2 && video.videoWidth>0 && video.videoHeight>0 && video.paused!==true && video.ended!==true;
    const cleanup=()=>{
      clearTimeout(timer);
      if(poll!==null)clearTimeout(poll);
      if(handle!==null)try{video.cancelVideoFrameCallback?.(handle);}catch{/* optional browser API */}
      sample=undefined;
      if(probe){probe.width=0;probe.height=0;probe=null;}
      signal.removeEventListener('abort',abort);
    };
    const finish=(marker:number)=>{
      if(done)return;done=true;
      lastCameraFrameEvidence.set(video,{marker,mediaTime:observedMedia,presented:observedPresented});
      cleanup();resolve(marker);
    };
    const fail=(error:unknown)=>{if(done)return;done=true;cleanup();reject(error);};
    const abort=()=>fail(new DOMException('Camera frame cancelled','AbortError'));
    const timer=setTimeout(()=>fail(new Error('Camera video frame timed out')),timeoutMs);
    if(signal.aborted){abort();return;}
    signal.addEventListener('abort',abort,{once:true});

    const pollFrame=()=>{
      poll=null;
      if(done)return;
      const clock=finiteFrameValue(video.currentTime);
      const count=readCameraFrameCount(video);
      if(ready()){
        // An increasing presented/decoded count proves a fresh presentation.
        if(count!==undefined && initialCount!==undefined && count>initialCount){
          finish(clock ?? observedMedia ?? count);return;
        }
        // If a real counter is available but frozen, do not treat a running
        // media clock alone as a fresh picture. Without counters, require an
        // actual positive clock advance since THIS wait began.
        if(initialCount===undefined && count===undefined && clock!==undefined &&
          initialClock!==undefined && clock>initialClock){
          finish(clock);return;
        }
        // Probe at most every third poll (~240ms), after ordinary evidence
        // has had time to arrive. Never sample a paused or unavailable video.
        if(Date.now()>=probeStart && (pollingTicks++%3)===0 && sampleChanged()){
          // A marker is opaque to the next wait; pixel evidence is verified
          // independently of any missing or frozen timestamp.
          finish(clock ?? observedMedia ?? previous?.marker ?? 0);return;
        }
      }
      // A stream clock/counter can legitimately reset on Safari. Wait for
      // subsequent positive progression rather than using the old origin.
      if(clock!==undefined && (initialClock===undefined || clock<initialClock))initialClock=clock;
      if(count!==undefined && (initialCount===undefined || count<initialCount))initialCount=count;
      poll=setTimeout(pollFrame,80);
    };
    const schedule=()=>{
      if(done || typeof video.requestVideoFrameCallback!=='function')return;
      try{
        handle=video.requestVideoFrameCallback((_now,meta)=>{
          handle=null;
          if(done)return;
          const media=finiteFrameValue(meta.mediaTime);
          const presented=finiteFrameValue(meta.presentedFrames);
          const mediaAdvanced=media!==undefined && (observedMedia===undefined || media>observedMedia);
          const presentedAdvanced=presented!==undefined && observedPresented!==undefined && presented>observedPresented;
          // Record the next baseline even if the stream has reset its clock.
          // A repeated callback alone is not positive evidence.
          if(media!==undefined)observedMedia=media;
          if(presented!==undefined)observedPresented=presented;
          if(ready() && (mediaAdvanced || presentedAdvanced)){
            finish(media ?? finiteFrameValue(video.currentTime) ?? presented!);return;
          }
          schedule();
        });
      }catch{/* callback API can fail on a live Safari stream; polling persists */}
    };
    if(typeof video.requestVideoFrameCallback==='function'){
      schedule();
      if(!done)poll=setTimeout(pollFrame,350);
    }else{
      poll=setTimeout(pollFrame,80);
    }
  });
}

async function encodeFrame(
  source: CanvasImageSource,
  crop: CameraRect,
  mirror: boolean,
  sharpen: boolean,
  sourceKind: CameraCaptureResult['source'],
  isCurrent: () => boolean,
  maxPixels?: number,
  maxBytes: number = CAMERA_MAX_BYTES,
  film: BoothFilmId = 'natural',
): Promise<CameraCaptureResult> {
  const size = getBoundedCameraSize(crop.width, crop.height, maxPixels);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Camera canvas unavailable');
    const drawOriginal = () => {
      ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? size.width : 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, crop.left, crop.top, crop.width, crop.height, 0, 0, size.width, size.height);
    };
    isCurrentOrThrow(isCurrent);
    drawOriginal();
    let sharpened = false;
    if (sharpen && size.width * size.height <= CAMERA_SHARPEN_MAX_PIXELS) {
      try {
        const pixels = ctx.getImageData(0, 0, size.width, size.height);
        sharpened = applyMildCameraSharpen(pixels.data, size.width, size.height);
        if (sharpened) ctx.putImageData(pixels, 0, 0);
      } catch {
        // Unsupported readback or enhancement failure must not lose the frame.
        drawOriginal();
        sharpened = false;
      }
    }
    const applySelectedFilm = () => {
      if (film === 'natural') return;
      const pixels = ctx.getImageData(0, 0, size.width, size.height);
      applyBoothFilm(pixels.data, film);
      ctx.putImageData(pixels, 0, 0);
    };
    applySelectedFilm();
    isCurrentOrThrow(isCurrent);
    let blob: Blob;
    try {
      blob = await toJpegBlob(canvas, 0.97);
    } catch (error) {
      if (!sharpened) throw error;
      // Recover an unmodified frame if optional enhancement cannot encode.
      drawOriginal();
      sharpened = false;
      applySelectedFilm();
      blob = await toJpegBlob(canvas, 0.97);
    }
    isCurrentOrThrow(isCurrent);
    if (blob.size > maxBytes) {
      // Re-encode from the same original canvas (never from a JPEG decode).
      blob = await toJpegBlob(canvas, 0.93);
      isCurrentOrThrow(isCurrent);
      if (blob.size > maxBytes) throw new Error('Camera photo exceeds safe attachment size');
    }
    return { ...size, blob, source: sourceKind, sharpened,
      ...(sharpen && !sharpened ? { notice: 'Giữ độ nét gốc; tăng nét nhẹ không áp dụng cho khung này.' } : {}) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Read common camera JPEG/PNG size headers before allocating the still-image
 * decoder. Unknown formats on a camera reporting very large dimensions fall back
 * to video, rather than risk decoding a multi-hundred-megabyte photo. */
export function readEncodedCameraDimensions(bytes: Uint8Array): CameraSize | null {
  const u16 = (offset: number) => (bytes[offset] << 8) | bytes[offset + 1];
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i++] !== 0xff) return null;
    while (bytes[i] === 0xff) i += 1;
    if (i >= bytes.length) return null;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) return null;
    const length = u16(i);
    if (length < 2 || i + length > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7) {
      return { width: u16(i + 5), height: u16(i + 3) };
    }
    i += length;
  }
  return null;
}

async function takeBoundedStill(plan: StillCameraPlan, settings: CameraPhotoSettings): Promise<Blob> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const photo = await Promise.race([
      plan.capture.takePhoto(settings),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Native photo capture timed out')), STILL_CAPTURE_TIMEOUT_MS);
      }),
    ]);
    if (!photo.size || photo.size > CAMERA_MAX_BYTES) throw new Error('Invalid native camera photo size');
    const dimensions = readEncodedCameraDimensions(new Uint8Array(await photo.slice(0, 256 * 1024).arrayBuffer()));
    const possiblePixels = dimensions
      ? dimensions.width * dimensions.height
      : (plan.capabilities.imageWidth?.max ?? Infinity) * (plan.capabilities.imageHeight?.max ?? Infinity);
    if (!positive(possiblePixels) || possiblePixels > MAX_STILL_DECODE_PIXELS) throw new Error('Native camera photo exceeds safe decode size');
    return photo;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function captureNoteCameraPhoto(
  video: HTMLVideoElement,
  still: StillCameraPlan | null,
  options: { mirror: boolean; sharpen: boolean; flash: boolean; isCurrent: () => boolean; maxPixels?: number; maxBytes?: number; film?: BoothFilmId },
): Promise<CameraCaptureResult> {
  const { mirror, sharpen, flash, isCurrent, maxPixels, maxBytes = CAMERA_MAX_BYTES, film = 'natural' } = options;
  const preview = { width: video.videoWidth, height: video.videoHeight };
  if (video.readyState < 2 || !positive(preview.width) || !positive(preview.height)) throw new Error('Camera not ready');
  isCurrentOrThrow(isCurrent);
  const settings = still ? createCameraPhotoSettings(still, preview, flash) : null;
  if (flash && !settings) throw new Error('Flash unavailable');
  let stillFailed = false;
  if (still && settings && typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      const original = await takeBoundedStill(still, settings);
      isCurrentOrThrow(isCurrent);
      // Decode the EXIF-oriented still once. No synthetic pixel generation.
      bitmap = await createImageBitmap(original, { imageOrientation: 'from-image' });
      isCurrentOrThrow(isCurrent);
      if (!positive(bitmap.width * bitmap.height) || bitmap.width * bitmap.height > MAX_STILL_DECODE_PIXELS) throw new Error('Decoded photo exceeds safe size');
      const crop = getStillCameraCrop(bitmap, preview);
      if (!crop) throw new Error('Native still orientation differs from the preview');
      const size = getBoundedCameraSize(crop.width, crop.height, maxPixels);
      const isExact = crop.left === 0 && crop.top === 0 && size.width === bitmap.width && size.height === bitmap.height;
      if (film === 'natural' && !mirror && isExact && original.size<=maxBytes && /^(image\/jpeg|image\/png|image\/webp)$/.test(original.type) &&
          (!sharpen || size.width * size.height > CAMERA_SHARPEN_MAX_PIXELS)) {
        return { ...size, blob: original, source: 'still', sharpened: false,
          ...(sharpen ? { notice: 'Ảnh độ phân giải cao được giữ nguyên nét gốc.' } : {}) };
      }
      return await encodeFrame(bitmap, crop, mirror, sharpen, 'still', isCurrent, maxPixels, maxBytes, film);
    } catch (error) {
      isCurrentOrThrow(isCurrent);
      if (flash) throw error; // No silent unflashed fallback after an armed flash.
      stillFailed = true;
    } finally {
      bitmap?.close();
    }
  } else if (flash) {
    throw new Error('Flash capture unavailable in this browser');
  }
  isCurrentOrThrow(isCurrent);
  if (video.readyState < 2) throw new Error('Camera frame unavailable');
  const result = await encodeFrame(video, { left: 0, top: 0, width: video.videoWidth, height: video.videoHeight }, mirror, sharpen, 'video', isCurrent, maxPixels, maxBytes, film);
  return stillFailed ? { ...result, notice: ['Không lấy được ảnh tĩnh độ phân giải cao; đã dùng khung camera thực.', result.notice].filter(Boolean).join(' ') } : result;
}
