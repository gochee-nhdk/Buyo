import { getContainedCameraRect, type CameraCaptureResult } from './cameraCapture';
import { boothLayout, boothPause, decodeFrame } from './photoBooth';
import { applyBoothFilm, BOOTH_LAYOUTS, drawBoothFrame, getBoothFrame, type BoothDesign, type BoothFilmId } from './photoBoothDesign';
import { processBoothPixels } from './photoBoothPixels';

export const BOOTH_PREVIEW_LIMITS = { maxEdge: 1100, maxPixels: 650_000 } as const;
export const BOOTH_HIGH_PREVIEW_LIMITS = { maxEdge: 2048, maxPixels: 2_400_000 } as const;
export const BOOTH_HIGH_PREVIEW_TILE_PIXELS=2_800_000;
export const BOOTH_COMPACT_PREVIEW_LIMITS={maxEdge:1440,maxPixels:1_450_000} as const;
const BOOTH_COMPACT_TILE_PIXELS=1_750_000;
const PREVIEW_FRAME_EDGE=420;
const UPGRADE_DEBOUNCE_MS=90;
type Size={width:number;height:number};
export interface BoothPreviewFrames {
  /** Fast neutral surfaces; the originals remain separate for final export. */
  tiles: HTMLCanvasElement[];
  sizes: Size[];
  filmTiles(film:BoothFilmId):readonly HTMLCanvasElement[];
  /** Best complete higher-quality tiles, only for the exact requested film. */
  highFilmTiles(film:BoothFilmId):readonly HTMLCanvasElement[]|null;
  readonly highLimits:PreviewLimits;
  /** Request the latest review only; neutral processing is never repeated. */
  requestUpgrade(film:BoothFilmId):void;
  subscribeUpgrade(listener:()=>void):()=>void;
  /** Suspend background work while full JPEG export is active. */
  pauseUpgrade():void;
  resumeUpgrade():void;
  dispose():void;
}
const check=(signal:AbortSignal)=>{if(signal.aborted)throw new DOMException('Preview cancelled','AbortError');};
const releaseSurfaces=(surfaces:HTMLCanvasElement[])=>{for(const tile of surfaces){tile.width=0;tile.height=0;}surfaces.length=0;};

/** Plan one set of source tiles for every same-count layout, not just the
 * currently selected design. Limit total bytes independently of source JPEG
 * dimensions. Each requested size is derived from actual source pixels. */
type PreviewLimits={maxEdge:number;maxPixels:number};
export function planBoothHighTiles(sizes:Size[],limits:PreviewLimits=BOOTH_HIGH_PREVIEW_LIMITS,tileBudget=BOOTH_HIGH_PREVIEW_TILE_PIXELS):Size[]{
  const scale=sizes.map(()=>0);
  for(const layout of BOOTH_LAYOUTS.filter(item=>item.count===sizes.length)){
    const geometry=boothLayout(sizes,{layout:layout.id,frame:'classic',film:'natural'},limits);
    sizes.forEach((size,i)=>{
      const rect=getContainedCameraRect(size,geometry.cells[i]);
      if(rect)scale[i]=Math.max(scale[i],Math.min(1,Math.max(rect.width/size.width,rect.height/size.height)));
    });
  }
  // The small pixel pad absorbs integer rounding across differently sized frame motifs.
  const proposed=sizes.map((size,i)=>({
    width:Math.max(1,Math.min(size.width,Math.ceil(size.width*Math.max(.001,scale[i]))+4)),
    height:Math.max(1,Math.min(size.height,Math.ceil(size.height*Math.max(.001,scale[i]))+4)),
  }));
  const total=proposed.reduce((sum,size)=>sum+size.width*size.height,0);
  if(total<=tileBudget)return proposed;
  const ratio=Math.sqrt(tileBudget/total);
  return proposed.map(size=>({width:Math.max(1,Math.floor(size.width*ratio)),height:Math.max(1,Math.floor(size.height*ratio))}));
}

type WorkerRequest={width:number;height:number}&(
  {operation:'neutral';buffer:ArrayBuffer;portrait:boolean;sharpen:boolean}|
  {operation:'decode-neutral';blob:Blob;portrait:boolean;sharpen:boolean}|
  {operation:'film';buffer:ArrayBuffer;film:BoothFilmId});
const supportsWorkerDecode=()=>typeof OffscreenCanvas==='function'&&typeof createImageBitmap==='function'&&typeof Worker==='function';
let workerMessageId=0;
function runWorker(worker:Worker,request:WorkerRequest,signal:AbortSignal):Promise<ArrayBuffer>{
  check(signal);
  const id=++workerMessageId;
  return new Promise<ArrayBuffer>((resolve,reject)=>{
    let timer:ReturnType<typeof setTimeout>|undefined,done=false;
    const cleanup=()=>{if(timer!==undefined)clearTimeout(timer);worker.removeEventListener('message',onMessage);worker.removeEventListener('error',onError);signal.removeEventListener('abort',onAbort);};
    const fail=(error:unknown)=>{if(done)return;done=true;cleanup();reject(error);};
    const onMessage=(event:MessageEvent)=>{
      if(done||event.data?.id!==id)return;
      const buffer=event.data.buffer;
      if(event.data.error||!(buffer instanceof ArrayBuffer)||buffer.byteLength!==request.width*request.height*4){fail(Error('Review worker failed'));return;}
      done=true;cleanup();resolve(buffer);
    };
    const onError=()=>fail(Error('Review worker failed'));
    const onAbort=()=>fail(new DOMException('Preview cancelled','AbortError'));
    worker.addEventListener('message',onMessage);worker.addEventListener('error',onError,{once:true});signal.addEventListener('abort',onAbort,{once:true});
    timer=setTimeout(()=>fail(Error('Review worker timed out')),12000);
    if(signal.aborted){onAbort();return;}
    try{worker.postMessage({...request,id},'buffer' in request?[request.buffer]:[]);}catch(error){fail(error);}
  });
}

function canvasWithSize(size:Size){
  const tile=document.createElement('canvas');tile.width=size.width;tile.height=size.height;
  return tile;
}

/** Background worker stage never borrows the capture AbortSignal: the modal
 * intentionally stops the camera after creating its first preview. A separate
 * controller is scoped to the review session and canceled on retake/close. */
export async function prepareBoothPreviewFrames(frames:readonly CameraCaptureResult[],signal:AbortSignal,portrait:boolean):Promise<BoothPreviewFrames>{
  const tiles:HTMLCanvasElement[]=[],neutral:ImageData[]=[];
  const highTiles:HTMLCanvasElement[]=[],highNeutral:ImageData[]=[];
  let cachedFilm:BoothFilmId|null=null,cachedTiles:HTMLCanvasElement[]=[];
  let highFilm:BoothFilmId|null=null,highColored:HTMLCanvasElement[]=[];
  const listeners=new Set<()=>void>(),sizes=frames.map(({width,height})=>({width,height}));
  let currentFilm:BoothFilmId='natural',timer:number|undefined,worker:Worker|null=null;
  let running=false,failed=false,neutralReady=false,disposed=false,paused=false,workerDecode=supportsWorkerDecode();
  let activeController:AbortController|null=null;
  // Compact touch devices get a smaller cache/texture allocation. Browser
  // capabilities are not a performance guarantee; desktop retains 2048 pixels.
  const memory=typeof navigator==='undefined'?undefined:(navigator as Navigator&{deviceMemory?:number}).deviceMemory;
  const compact=(typeof window!=='undefined'&&typeof navigator!=='undefined'&&navigator.maxTouchPoints>0&&
    Math.min(window.innerWidth,window.innerHeight)<760)||(typeof memory==='number'&&memory<=4);
  const highLimits=compact?BOOTH_COMPACT_PREVIEW_LIMITS:BOOTH_HIGH_PREVIEW_LIMITS;
  const tileBudget=compact?BOOTH_COMPACT_TILE_PIXELS:BOOTH_HIGH_PREVIEW_TILE_PIXELS;
  const dispose=()=>{
    if(disposed)return;
    disposed=true;activeController?.abort();
    if(timer!==undefined)window.clearTimeout(timer);
    timer=undefined;worker?.terminate();worker=null;
    releaseSurfaces(tiles);releaseSurfaces(cachedTiles);releaseSurfaces(highTiles);releaseSurfaces(highColored);
    neutral.length=0;highNeutral.length=0;cachedFilm=null;highFilm=null;neutralReady=false;listeners.clear();
  };
  const filmTiles=(film:BoothFilmId):readonly HTMLCanvasElement[]=>{
    if(film==='natural')return tiles;
    if(cachedFilm===film)return cachedTiles;
    const next:HTMLCanvasElement[]=[];
    try{
      for(const source of neutral){
        const canvas=canvasWithSize(source);next.push(canvas);
        const ctx=canvas.getContext('2d');if(!ctx)throw Error('Film preview unavailable');
        const pixels=new Uint8ClampedArray(source.data);applyBoothFilm(pixels,film);
        ctx.putImageData(new ImageData(pixels,source.width,source.height),0,0);
      }
      releaseSurfaces(cachedTiles);cachedTiles=next;cachedFilm=film;
      return cachedTiles;
    }catch(err){releaseSurfaces(next);throw err;}
  };
  const highFilmTiles=(film:BoothFilmId):readonly HTMLCanvasElement[]|null=>{
    if(!neutralReady||disposed)return null;
    if(film==='natural')return highTiles;
    return highFilm===film?highColored:null;
  };
  const emit=()=>{if(!disposed&&!paused)for(const listener of listeners)listener();};
  const ensureWorker=()=>{
    if(!worker&&typeof Worker==='function'&&typeof ImageData==='function')
      worker=new Worker(new URL('./photoBoothPreview.worker.ts',import.meta.url),{type:'module'});
    if(!worker)throw Error('Progressive review worker unavailable');
    return worker;
  };
  const buildNeutralTile=async(frame:CameraCaptureResult,size:Size,tile:HTMLCanvasElement,activeSignal:AbortSignal,preferWorker:boolean)=>{
    const ctx=tile.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw Error('Review canvas unavailable');
    if(workerDecode){
      try{
        const buffer=await runWorker(ensureWorker(),{operation:'decode-neutral',...size,blob:frame.blob,portrait,sharpen:!frame.sharpened},activeSignal);
        check(activeSignal);
        const enhanced=new ImageData(new Uint8ClampedArray(buffer),size.width,size.height);
        ctx.putImageData(enhanced,0,0);return enhanced;
      }catch{
        check(activeSignal);
        // Worker-native decode is optional. Do not retry it for every tile on
        // a device/browser where OffscreenCanvas or decoder is unavailable.
        workerDecode=false;worker?.terminate();worker=null;
      }
    }
    const {image,release}=await decodeFrame(frame.blob,activeSignal);
    let data:ImageData;
    try{
      check(activeSignal);
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      ctx.drawImage(image,0,0,size.width,size.height);
      data=ctx.getImageData(0,0,size.width,size.height);
    }finally{release();}
    if(preferWorker){
      const buffer=await runWorker(ensureWorker(),{operation:'neutral',...size,
        buffer:data.data.buffer as ArrayBuffer,portrait,sharpen:!frame.sharpened},activeSignal);
      check(activeSignal);
      data=new ImageData(new Uint8ClampedArray(buffer),size.width,size.height);
      ctx.putImageData(data,0,0);
    }else{
      const polished=processBoothPixels(data.data,{...size,portrait,sharpen:!frame.sharpened,film:'natural'});
      if(polished.changed)ctx.putImageData(data,0,0);
    }
    return data;
  };
  const buildHighNeutral=async(upgradeSignal:AbortSignal)=>{
    const next=planBoothHighTiles(sizes,highLimits,tileBudget);
    for(let i=0;i<frames.length;i++){
      check(upgradeSignal);
      await boothPause(upgradeSignal,0);
      const tile=canvasWithSize(next[i]);highTiles.push(tile);
      highNeutral.push(await buildNeutralTile(frames[i],next[i],tile,upgradeSignal,true));
    }
    check(upgradeSignal);neutralReady=true;
  };
  const buildHighFilm=async(film:BoothFilmId,upgradeSignal:AbortSignal)=>{
    const next:HTMLCanvasElement[]=[];
    try{
      for(const source of highNeutral){
        check(upgradeSignal);
        // No queued work for discarded selections: finish at most the currently
        // running tile, then let the scheduler request the latest film.
        if(currentFilm!==film)return;
        await boothPause(upgradeSignal,0);
        if(currentFilm!==film)return;
        const pixels=new Uint8ClampedArray(source.data);
        const buffer=await runWorker(ensureWorker(),{operation:'film',width:source.width,height:source.height,
          buffer:pixels.buffer as ArrayBuffer,film},upgradeSignal);
        check(upgradeSignal);
        if(currentFilm!==film)return;
        const tile=canvasWithSize(source);next.push(tile);
        const ctx=tile.getContext('2d');if(!ctx)throw Error('High film canvas unavailable');
        ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer),source.width,source.height),0,0);
      }
      check(upgradeSignal);
      if(currentFilm!==film)return;
      releaseSurfaces(highColored);highColored=next;highFilm=film;
    }finally{if(highColored!==next)releaseSurfaces(next);}
  };
  const schedule=()=>{
    if(disposed||failed||running||paused||highFilmTiles(currentFilm))return;
    if(timer!==undefined)window.clearTimeout(timer);
    timer=window.setTimeout(()=>{
      timer=undefined;
      if(disposed||failed||running||paused||highFilmTiles(currentFilm))return;
      running=true;
      const controller=new AbortController();activeController=controller;const upgradeSignal=controller.signal;
      void (async()=>{
        try{
          // Without safe Worker support, keep the exact responsive low preview.
          // Never fall back to a large synchronous pixel loop on the UI thread.
          ensureWorker();
          if(!neutralReady)await buildHighNeutral(upgradeSignal);
          check(upgradeSignal);
          const film=currentFilm;
          if(film!=='natural'&&!highFilmTiles(film))await buildHighFilm(film,upgradeSignal);
          if(highFilmTiles(currentFilm))emit();
        }catch{
          if(!disposed&&!upgradeSignal.aborted){
            failed=true;worker?.terminate();worker=null;
            releaseSurfaces(highTiles);releaseSurfaces(highColored);highNeutral.length=0;highFilm=null;neutralReady=false;
          }
        }finally{
          if(activeController===controller)activeController=null;
          running=false;
          if(!disposed&&!failed&&!paused&&!highFilmTiles(currentFilm))schedule();
        }
      })();
    },UPGRADE_DEBOUNCE_MS);
  };
  const requestUpgrade=(film:BoothFilmId)=>{
    if(disposed)return;
    currentFilm=film;schedule();
  };
  const subscribeUpgrade=(listener:()=>void)=>{
    listeners.add(listener);return ()=>{listeners.delete(listener);};
  };
  const pauseUpgrade=()=>{
    if(disposed||paused)return;
    paused=true;
    if(timer!==undefined)window.clearTimeout(timer);
    timer=undefined;activeController?.abort();worker?.terminate();worker=null;
    // Keep a completed neutral/film cache and visible canvas. If the neutral
    // pass was interrupted, all incomplete source surfaces are discarded.
    if(!neutralReady){releaseSurfaces(highTiles);highNeutral.length=0;}
  };
  const resumeUpgrade=()=>{
    if(disposed||!paused)return;
    paused=false;schedule();
  };
  try{
    for(const frame of frames){
      check(signal);
      const frameEdge=frames.length===6?340:PREVIEW_FRAME_EDGE;
      const scale=Math.min(1,frameEdge/Math.max(frame.width,frame.height));
      const size={width:Math.max(1,Math.round(frame.width*scale)),height:Math.max(1,Math.round(frame.height*scale))};
      const tile=canvasWithSize(size);tiles.push(tile);
      neutral.push(await buildNeutralTile(frame,size,tile,signal,false));
      await boothPause(signal,0);
    }
    check(signal);
    return {tiles,sizes,filmTiles,highFilmTiles,highLimits,requestUpgrade,subscribeUpgrade,pauseUpgrade,resumeUpgrade,dispose};
  }catch(err){dispose();throw err;}
}

/** If the global tile budget constrained an unusual asymmetric design, size
 * the high review to its available texture pixels instead of enlarging them. */
function highGeometry(sizes:Size[],tiles:readonly HTMLCanvasElement[],design:BoothDesign,limits:PreviewLimits){
  let geometry=boothLayout(sizes,design,limits);
  for(let pass=0;pass<3;pass++){
    const ratio=Math.min(1,...tiles.map((tile,i)=>{
      const rect=getContainedCameraRect(sizes[i],geometry.cells[i]);
      return rect?Math.min(tile.width/Math.max(1,Math.floor(rect.width)),tile.height/Math.max(1,Math.floor(rect.height))):1;
    }));
    if(ratio>=1)return geometry;
    geometry=boothLayout(sizes,design,{...limits,maxEdge:Math.max(1,Math.floor(Math.max(geometry.width,geometry.height)*ratio)-2)});
  }
  return geometry;
}

/** Publish only complete, exact selected-style surfaces. A film change draws
 * the bounded low-resolution image synchronously while the worker prepares
 * only the latest high-resolution color; layout/frame changes reuse surfaces. */
export function drawBoothPreview(canvas:HTMLCanvasElement,prepared:BoothPreviewFrames,design:BoothDesign,forceLow=false):void{
  const high=forceLow?null:prepared.highFilmTiles(design.film);
  const tiles=high??prepared.filmTiles(design.film);
  const layout=high?highGeometry(prepared.sizes,tiles,design,prepared.highLimits):boothLayout(prepared.sizes,design,BOOTH_PREVIEW_LIMITS);
  if(canvas.width!==layout.width)canvas.width=layout.width;
  if(canvas.height!==layout.height)canvas.height=layout.height;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Photo Booth preview canvas unavailable');
  drawBoothFrame(ctx,getBoothFrame(design.frame),layout.width,layout.height,layout.inset,layout.footer);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  for(let i=0;i<tiles.length;i++){
    const cell=layout.cells[i],rect=getContainedCameraRect(prepared.sizes[i],cell);
    if(!rect)throw Error('Photo Booth preview invalid geometry');
    const x=Math.round(cell.left+rect.left),y=Math.round(cell.top+rect.top);
    const w=Math.max(1,Math.floor(rect.width)),h=Math.max(1,Math.floor(rect.height));
    ctx.drawImage(tiles[i],x,y,w,h);
  }
  canvas.dataset.boothDesign=`${design.layout}:${design.frame}:${design.film}`;
  canvas.dataset.boothQuality=high?'high':'fast';
}
