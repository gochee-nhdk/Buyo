import { CAMERA_MAX_BYTES, getBoundedCameraSize, getContainedCameraRect, type CameraCaptureResult, type CameraSize } from './cameraCapture';
import { DEFAULT_BOOTH_DESIGN, drawBoothFrame, getBoothFrame, getBoothLayout, type BoothDesign } from './photoBoothDesign';
import { processBoothPixels, type BoothPixelOptions } from './photoBoothPixels';

export const BOOTH_FRAMES = 3;
export const BOOTH_COUNTDOWN = 3;
export const BOOTH_COUNTDOWN_CHOICES = [2,3,5,8,10] as const;
export type BoothCountdown = typeof BOOTH_COUNTDOWN_CHOICES[number];
const cancelled = () => new DOMException('Photo Booth cancelled', 'AbortError');
const check = (signal: AbortSignal) => { if (signal.aborted) throw cancelled(); };
class BoothOperationTimeoutError extends Error {
  constructor() { super('Photo Booth operation timed out'); this.name = 'BoothOperationTimeoutError'; }
}

/** Rejects cancelled or stalled browser tasks immediately and never leaves a
 * pending timer. Optional late-resource disposal closes a bitmap after abort. */
export function boothBounded<T>(task: Promise<T>, signal: AbortSignal, ms: number, disposeLate?: (value:T)=>void): Promise<T> {
  return new Promise((resolve,reject)=>{
    let done=false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clean=()=>{if(timer!==undefined) clearTimeout(timer); signal.removeEventListener('abort',abort);};
    const fail=(error:unknown)=>{if(done)return;done=true;clean();reject(error);};
    const abort=()=>fail(cancelled());
    task.then(value=>{if(done){disposeLate?.(value);return;}done=true;clean();resolve(value);},fail);
    if(signal.aborted){abort();return;}
    signal.addEventListener('abort',abort,{once:true});
    timer=setTimeout(()=>fail(new BoothOperationTimeoutError()),ms);
  });
}

export function boothPause(signal: AbortSignal, milliseconds: number) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return; }
    const abort = () => { clearTimeout(timer); reject(cancelled()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export interface PhotoBoothSessionOptions<T> {
  /** Previously completed exposures from this same session, in order. */
  initialFrames?: readonly T[];
  /** Called after each successful new exposure, with its zero-based index. */
  onFrame?: (frame: T, index: number) => void;
  /** Explicit opt-in to a single retry per exposure, after a new countdown.
   * Never called for cancellation or an unconfirmed operation timeout. */
  shouldRetry?: (error: unknown, index: number, attempt: number) => boolean;
}

/** A single sequential session; each shot follows a visible configurable
 * countdown. Completed exposures survive a later recoverable failure in the
 * caller's session. No overlapping or speculative captures are performed. */
export async function runPhotoBooth<T>(signal: AbortSignal, capture: () => Promise<T>,
  progress: (shot: number, remaining: number) => void, count: number = BOOTH_FRAMES, countdown: BoothCountdown = BOOTH_COUNTDOWN,
  options: PhotoBoothSessionOptions<T> = {}): Promise<T[]> {
  if (![3,4,6].includes(count)) throw new Error('Unsupported Photo Booth layout');
  if (!BOOTH_COUNTDOWN_CHOICES.includes(countdown)) throw new Error('Unsupported Photo Booth countdown');
  const frames: T[] = [...(options.initialFrames ?? [])];
  if (frames.length > count) throw new Error('Photo Booth has too many initial frames');
  check(signal);
  for (let index = frames.length; index < count; index++) {
    let attempt = 1;
    for (;;) {
      for (let remaining = countdown; remaining > 0; remaining--) {
        check(signal);
        progress(index + 1, remaining);
        await boothPause(signal, 1000);
      }
      check(signal);
      progress(index + 1, 0);
      let captured: T;
      try {
        check(signal);
        captured = await boothBounded(capture(), signal, 16000);
        check(signal);
      } catch (error) {
        check(signal);
        if (attempt === 1 && !(error instanceof BoothOperationTimeoutError) &&
            !(error instanceof Error && error.name === 'AbortError') &&
            options.shouldRetry?.(error, index, attempt)) {
          attempt++;
          continue;
        }
        throw error;
      }
      frames.push(captured);
      options.onFrame?.(captured, index);
      break;
    }
  }
  return frames;
}

/** One bounded layout shared by preview, thumbnails and full export.
 * Spans create asymmetric grids without overlap. Each source stays fully
 * contained; base width is constrained by its span to avoid upscaling. */
export function boothLayout(frames: CameraSize[], design: BoothDesign = DEFAULT_BOOTH_DESIGN,
  limits?: {maxEdge?: number; maxPixels?: number}) {
  const selected = getBoothLayout(design.layout);
  const frameStyle = getBoothFrame(design.frame);
  if (frames.length !== selected.count || frames.some(({width, height}) => !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)) throw new Error('Invalid Photo Booth frames');
  const edge=limits?.maxEdge, pixelLimit=limits?.maxPixels;
  if ((edge!==undefined&&(!Number.isSafeInteger(edge)||edge<1))||(pixelLimit!==undefined&&(!Number.isSafeInteger(pixelLimit)||pixelLimit<1)))throw new Error('Invalid Photo Booth preview limit');
  // Allow the gaps within a spanning tile, not just the unit widths.
  const width = Math.min(...frames.map((frame,i) => Math.floor(frame.width/(selected.tiles[i].columns + (selected.tiles[i].columns-1)*.025))));
  const height = Math.max(...frames.map(frame => Math.round(frame.height * width / frame.width)));
  const spanScale=Math.sqrt(Math.max(...selected.tiles.map(tile=>Math.max(tile.rows,tile.columns))));
  const decorativeMargin=['lace','petals','neon','bows','postage','daisies','porcelain'].includes(frameStyle.motif)?.085:.07;
  const margin = Math.max(1, Math.round(width * (frameStyle.id === 'classic' ? .025 : decorativeMargin*spanScale)));
  const gap = frameStyle.id === 'classic' ? margin : Math.max(1, Math.round(width*.025));
  const footer = frameStyle.id === 'classic' ? 0 : Math.max(1, Math.round(width*.13*Math.sqrt(selected.columns)*spanScale));
  const w = selected.columns*width+(selected.columns-1)*gap+margin*2;
  const h = selected.rows*height+(selected.rows-1)*gap+margin*2+footer;
  const total = getBoundedCameraSize(w,h,pixelLimit);
  if(edge!==undefined && Math.max(total.width,total.height)>edge){
    const scale=edge/Math.max(total.width,total.height);
    total.width=Math.max(1,Math.floor(total.width*scale));total.height=Math.max(1,Math.floor(total.height*scale));
  }
  const ratio = Math.min(total.width/w,total.height/h);
  const inset = Math.max(1,Math.floor(margin*ratio));
  const tileGap = Math.max(1,Math.floor(gap*ratio));
  const footerHeight = Math.floor(footer*ratio);
  const cell = {width: Math.floor((total.width-inset*2-(selected.columns-1)*tileGap)/selected.columns),
    height: Math.floor((total.height-inset*2-(selected.rows-1)*tileGap-footerHeight)/selected.rows)};
  if (cell.width < 1 || cell.height < 1) throw new Error('Photo Booth image too small');
  const cells = selected.tiles.map(t=>{
    const tileWidth=t.columns*cell.width+(t.columns-1)*tileGap;
    const tileHeight=t.rows*cell.height+(t.rows-1)*tileGap;
    return {left:inset+t.column*(cell.width+tileGap),top:inset+t.row*(cell.height+tileGap),width:tileWidth,height:tileHeight};
  });
  return {...total,inset,cell,cells,gap:tileGap,footer:footerHeight};
}

// Kept public for existing camera-specific regression tests.
export { polishPortrait } from './photoBoothPixels';

type PixelResponse={buffer:ArrayBuffer;changed:boolean;sharpened:boolean;denoised:boolean};
function runPixelWorker(worker:Worker, data:ImageData|Blob, options:BoothPixelOptions, signal:AbortSignal):Promise<PixelResponse>{
  const response=new Promise<PixelResponse>((resolve,reject)=>{
    const cleanup=()=>{worker.removeEventListener('message',onMessage);worker.removeEventListener('error',onError);signal.removeEventListener('abort',onAbort);};
    const onMessage=(event:MessageEvent)=>{cleanup();const value=event.data;if(value?.error||!(value?.buffer instanceof ArrayBuffer)||value.buffer.byteLength!==options.width*options.height*4)reject(new Error('Photo Booth pixel worker failed'));else resolve(value);};
    const onError=()=>{cleanup();reject(new Error('Photo Booth pixel worker error'));};
    const onAbort=()=>{cleanup();reject(cancelled());};
    if(signal.aborted){onAbort();return;}
    worker.addEventListener('message',onMessage,{once:true});worker.addEventListener('error',onError,{once:true});signal.addEventListener('abort',onAbort,{once:true});
    try{
      if(data instanceof Blob)worker.postMessage({blob:data,options});
      else{const buffer=data.data.buffer as ArrayBuffer;worker.postMessage({buffer,options},[buffer]);}
    }catch(error){cleanup();reject(error);}
  });
  return boothBounded(response,signal,12000);
}

export async function decodeFrame(blob: Blob, signal: AbortSignal): Promise<{ image: CanvasImageSource; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await boothBounded(createImageBitmap(blob),signal,7000,b=>b.close());
      return { image: bitmap, release: () => bitmap.close() };
    } catch { check(signal); /* Try the browser's normal image decoder. */ }
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    const ready = typeof image.decode === 'function' ? (image.src=url,image.decode()) :
      new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Cannot decode camera frame'));image.src=url;});
    await boothBounded(ready,signal,7000);
    return { image, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    image.src='';
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function composePhotoBooth(frames: CameraCaptureResult[], signal: AbortSignal, portrait: boolean, design: BoothDesign = DEFAULT_BOOTH_DESIGN): Promise<CameraCaptureResult> {
  check(signal);
  const layout = boothLayout(frames,design);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width; canvas.height = layout.height;
  let pixelWorker:Worker|null=null;
  let workerAttempted=false,workerDecode=typeof OffscreenCanvas==='function'&&typeof createImageBitmap==='function';
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Photo Booth canvas unavailable');
    drawBoothFrame(ctx,getBoothFrame(design.frame),layout.width,layout.height,layout.inset,layout.footer);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    let enhanced = frames.every(frame=>frame.sharpened);
    let denoised=false;
    for (let i = 0; i < frames.length; i++) {
      check(signal);
      const cell=layout.cells[i];
      const rect = getContainedCameraRect(frames[i], cell);
      if (!rect) throw new Error('Invalid Photo Booth image geometry');
      const x = Math.round(cell.left + rect.left), y = Math.round(cell.top + rect.top);
      const width = Math.max(1, Math.floor(rect.width)), height = Math.max(1, Math.floor(rect.height));
      const needsPixels=portrait||design.film!=='natural'||!frames[i].sharpened;
      const options={width,height,portrait,sharpen:!frames[i].sharpened,film:design.film};
      if(needsPixels&&!workerAttempted){
        workerAttempted=true;
        try{if(typeof Worker==='function'&&typeof ImageData==='function')pixelWorker=new Worker(new URL('./photoBoothPixels.worker.ts',import.meta.url),{type:'module'});}catch{pixelWorker=null;}
      }
      if(needsPixels&&pixelWorker&&workerDecode){
        try{
          // Decode, resize and retouch the actual output-sized tile entirely
          // off the UI thread. No main-thread large canvas readback.
          const result=await runPixelWorker(pixelWorker,frames[i].blob,options,signal);
          check(signal);
          ctx.putImageData(new ImageData(new Uint8ClampedArray(result.buffer),width,height),x,y);
          enhanced ||= result.sharpened;
          denoised ||= result.denoised;
          await boothPause(signal,0);
          continue;
        }catch{
          check(signal);
          // This optional path can fail on browser decoder limitations. Keep
          // the same original frames and exact color via the bounded fallback.
          workerDecode=false;pixelWorker.terminate();pixelWorker=null;
          try{pixelWorker=new Worker(new URL('./photoBoothPixels.worker.ts',import.meta.url),{type:'module'});}catch{/* synchronous fallback */}
        }
      }
      const { image, release } = await decodeFrame(frames[i].blob,signal);
      try {
        check(signal);
        ctx.drawImage(image, x, y, width, height);
        // Process actual-sized tiles, not six full-resolution buffers. Apply the
        // exact selected film before the one final export. No generated detail.
        if (needsPixels) {
          try {
            let processed=false;
            if(pixelWorker){
              try{
                const result=await runPixelWorker(pixelWorker,ctx.getImageData(x,y,width,height),options,signal);
                check(signal);
                if(result.changed)ctx.putImageData(new ImageData(new Uint8ClampedArray(result.buffer),width,height),x,y);
                enhanced ||= result.sharpened;
                denoised ||= result.denoised;
                processed=true;
              }catch{
                pixelWorker.terminate();pixelWorker=null;check(signal);
              }
            }
            if(!processed){
              const data=ctx.getImageData(x,y,width,height);
              const result=processBoothPixels(data.data,options);
              if(result.changed)ctx.putImageData(data,x,y);
              enhanced ||= result.sharpened;
                denoised ||= result.denoised;
            }
          } catch {
            check(signal);
            // The local pixel renderer includes tone curves and color
            // protection beyond CSS. Never silently export a different look.
            // Original exposures remain available for a retry.
            if(design.film!=='natural')throw new Error('Photo Booth film processing unavailable');
          }
        }
      } finally { release(); }
      await boothPause(signal, 0);
    }
    const encode = (quality: number) => boothBounded(new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob?.type === 'image/jpeg' && blob.size > 0 ? resolve(blob) : reject(new Error('Photo Booth export unavailable')), 'image/jpeg', quality);
    }),signal,10000);
    let blob = await encode(0.97);
    check(signal);
    if (blob.size > CAMERA_MAX_BYTES) blob = await encode(0.93);
    check(signal);
    if (blob.size > CAMERA_MAX_BYTES) throw new Error('Photo Booth attachment too large');
    return { blob, width: layout.width, height: layout.height, source: frames.every(frame => frame.source === 'still') ? 'still' : 'video', sharpened: enhanced, denoised };
  } finally { pixelWorker?.terminate();canvas.width = 0; canvas.height = 0; }
}
