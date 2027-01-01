import { afterEach,describe,expect,it,vi } from 'vitest';
import { BOOTH_COMPACT_PREVIEW_LIMITS,BOOTH_HIGH_PREVIEW_LIMITS,BOOTH_HIGH_PREVIEW_TILE_PIXELS,drawBoothPreview,planBoothHighTiles,prepareBoothPreviewFrames } from './photoBoothPreview';
import { decodeFrame } from './photoBooth';
import { processBoothPixels } from './photoBoothPixels';
import { applyBoothFilm, BOOTH_LAYOUTS } from './photoBoothDesign';
vi.mock('./photoBooth',async importOriginal=>({...await importOriginal<typeof import('./photoBooth')>(),decodeFrame:vi.fn(async()=>({image:{} as CanvasImageSource,release:vi.fn()}))}));
vi.mock('./photoBoothPixels',async importOriginal=>({...await importOriginal<typeof import('./photoBoothPixels')>(),processBoothPixels:vi.fn(()=>({changed:false,sharpened:false,denoised:false}))}));
vi.mock('./photoBoothDesign',async importOriginal=>({...await importOriginal<typeof import('./photoBoothDesign')>(),applyBoothFilm:vi.fn()}));
const frame={width:1920,height:1080,source:'video' as const,sharpened:false,blob:new Blob(['test'],{type:'image/jpeg'})};
function setup(){
  const draw=vi.fn(), put=vi.fn(),get=vi.fn((x:number,y:number,w:number,h:number)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}));
  const canvases:ReturnType<typeof make>[]=[];
  function make(){return {width:0,height:0,dataset:{},getContext:()=>({fillRect:vi.fn(),drawImage:draw,getImageData:get,putImageData:put,save:vi.fn(),restore:vi.fn()})};}
  vi.stubGlobal('document',{createElement:vi.fn(()=>{const canvas=make();canvases.push(canvas);return canvas;})});
  vi.stubGlobal('window',{setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout});
  vi.stubGlobal('ImageData',class {constructor(public data:Uint8ClampedArray,public width:number,public height:number){}});
  return {draw,put,get,make,canvases};
}
afterEach(()=>{vi.clearAllMocks();vi.unstubAllGlobals()});
describe('bounded and reusable Photo Booth review',()=>{
  it('prepares neutral surfaces once; caches the selected film and does no pixel work for layout/frame changes',async()=>{
    const {make}=setup();
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    expect(decodeFrame).toHaveBeenCalledTimes(3);expect(processBoothPixels).toHaveBeenCalledTimes(3);
    expect(prepared.tiles.every(c=>Math.max(c.width,c.height)<=420)).toBe(true);
    const canvas=make() as unknown as HTMLCanvasElement;
    drawBoothPreview(canvas,prepared,{layout:'strip-3',frame:'classic',film:'golden'});
    expect(applyBoothFilm).toHaveBeenCalledTimes(3);
    drawBoothPreview(canvas,prepared,{layout:'wide-3',frame:'classic',film:'golden'});
    expect(applyBoothFilm).toHaveBeenCalledTimes(3);
    const old=[...prepared.filmTiles('golden')];
    drawBoothPreview(canvas,prepared,{layout:'hero-3',frame:'classic',film:'journal'});
    expect(applyBoothFilm).toHaveBeenCalledTimes(6);
    expect(old.every(c=>c.width===0&&c.height===0)).toBe(true);
    expect(canvas.width*canvas.height).toBeLessThanOrEqual(650000);
    expect(canvas.dataset.boothDesign).toBe('hero-3:classic:journal');
    expect(canvas.dataset.boothQuality).toBe('fast');
    const neutral=[...prepared.tiles],colored=[...prepared.filmTiles('journal')];prepared.dispose();
    expect([...neutral,...colored].every(c=>c.width===0&&c.height===0)).toBe(true);
  });
  it('does not publish a preview when cancellation happens during decoding',async()=>{
    setup();
    const controller=new AbortController(),close=vi.fn();
    vi.mocked(decodeFrame).mockImplementationOnce(async()=>{controller.abort();return {image:{} as CanvasImageSource,release:close};});
    await expect(prepareBoothPreviewFrames([frame,frame,frame],controller.signal,false)).rejects.toHaveProperty('name','AbortError');
    expect(close).toHaveBeenCalledOnce();expect(processBoothPixels).not.toHaveBeenCalled();
  });
});

type WorkerRequest={id:number;operation:'neutral'|'film'|'decode-neutral';film?:string;width:number;height:number;buffer?:ArrayBuffer;blob?:Blob};
function workerSetup(hold:(req:WorkerRequest)=>boolean=()=>false){
  const posted:WorkerRequest[]=[];let held:undefined|(()=>void);
  const terminate=vi.fn();
  class MockWorker{
    private listeners=new Map<string,Set<(event:{data:unknown})=>void>>();
    addEventListener(name:string,listener:(event:{data:unknown})=>void){
      const values=this.listeners.get(name)??new Set();values.add(listener);this.listeners.set(name,values);
    }
    removeEventListener(name:string,listener:(event:{data:unknown})=>void){this.listeners.get(name)?.delete(listener);}
    postMessage(req:WorkerRequest){
      posted.push(req);
      const finish=()=>{for(const listener of this.listeners.get('message')??[])listener({data:{id:req.id,buffer:req.buffer??new ArrayBuffer(req.width*req.height*4)}});};
      if(hold(req))held=finish;
      else setTimeout(finish,0);
    }
    terminate(){terminate();this.listeners.clear();}
  }
  vi.stubGlobal('Worker',MockWorker);
  return {posted,terminate,release:()=>{if(held){const finish=held;held=undefined;finish();}},isHeld:()=>Boolean(held)};
}

describe('progressive sharp review',()=>{
  it('plans detailed bounded textures across all compatible layouts without exceeding source resolution',()=>{
    for(const count of [3,4,6]){
      const sizes=Array.from({length:count},()=>({width:1920,height:1080}));
      const plan=planBoothHighTiles(sizes);
      expect(plan).toHaveLength(count);
      expect(plan.every((tile,i)=>tile.width<=sizes[i].width&&tile.height<=sizes[i].height)).toBe(true);
      expect(plan.some(tile=>tile.width>900)).toBe(true);
      expect(plan.reduce((sum,tile)=>sum+tile.width*tile.height,0)).toBeLessThanOrEqual(BOOTH_HIGH_PREVIEW_TILE_PIXELS);
    }
    expect(planBoothHighTiles([{width:320,height:180},{width:320,height:180},{width:320,height:180}]).every(tile=>tile.width<=320&&tile.height<=180)).toBe(true);
  });

  it('publishes the fast review immediately, then sharpens once in the worker even after the capture signal ends',async()=>{
    const {make,draw}=setup();
    const {posted,terminate}=workerSetup();
    const capture=new AbortController();
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],capture.signal,true);
    const canvas=make() as unknown as HTMLCanvasElement;
    const design={layout:'wide-3',frame:'classic',film:'natural'} as const;
    drawBoothPreview(canvas,prepared,design);const fastEdge=Math.max(canvas.width,canvas.height);
    expect(canvas.dataset.boothQuality).toBe('fast');expect(posted).toHaveLength(0);
    expect(decodeFrame).toHaveBeenCalledTimes(3);expect(processBoothPixels).toHaveBeenCalledTimes(3);
    capture.abort(); // QuickNoteCameraModal.stopStream() must not stop this later review upgrade.
    const onReady=vi.fn();prepared.subscribeUpgrade(onReady);prepared.requestUpgrade('natural');
    await vi.waitFor(()=>expect(onReady).toHaveBeenCalledOnce(),{timeout:2000});
    expect(posted.filter(r=>r.operation==='neutral')).toHaveLength(3);
    expect(decodeFrame).toHaveBeenCalledTimes(6);
    expect(processBoothPixels).toHaveBeenCalledTimes(3); // high neutral ran only in Worker mock
    drawBoothPreview(canvas,prepared,design);
    expect(canvas.dataset.boothQuality).toBe('high');expect(Math.max(canvas.width,canvas.height)).toBeGreaterThan(fastEdge);
    expect(canvas.width*canvas.height).toBeLessThanOrEqual(BOOTH_HIGH_PREVIEW_LIMITS.maxPixels);
    for(const layout of BOOTH_LAYOUTS.filter(x=>x.count===3)){
      draw.mockClear();drawBoothPreview(canvas,prepared,{...design,layout:layout.id});
      expect(draw.mock.calls.every(([tile,, ,w,h])=>w<=tile.width&&h<=tile.height)).toBe(true);
      expect(canvas.dataset.boothQuality).toBe('high');
    }
    expect(decodeFrame).toHaveBeenCalledTimes(6);expect(posted.filter(r=>r.operation==='neutral')).toHaveLength(3);
    const high=[...prepared.highFilmTiles('natural')!];prepared.dispose();
    expect(high.every(tile=>tile.width===0&&tile.height===0)).toBe(true);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('renders precise fast film changes while high color work skips stale queued selections',async()=>{
    const {make}=setup();
    const mock=workerSetup(req=>req.operation==='film'&&req.film==='golden');
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    const canvas=make() as unknown as HTMLCanvasElement;
    const design={layout:'wide-3',frame:'classic',film:'golden'} as const;
    const onReady=vi.fn();prepared.subscribeUpgrade(onReady);
    drawBoothPreview(canvas,prepared,design);prepared.requestUpgrade('golden');
    expect(canvas.dataset.boothQuality).toBe('fast');
    await vi.waitFor(()=>expect(mock.isHeld()).toBe(true),{timeout:2000});
    prepared.requestUpgrade('journal');drawBoothPreview(canvas,prepared,{...design,film:'journal'});
    expect(canvas.dataset.boothDesign).toBe('wide-3:classic:journal');expect(canvas.dataset.boothQuality).toBe('fast');
    expect(prepared.highFilmTiles('journal')).toBeNull();
    mock.release();
    await vi.waitFor(()=>expect(prepared.highFilmTiles('journal')).not.toBeNull(),{timeout:2000});
    expect(prepared.highFilmTiles('golden')).toBeNull();
    expect(mock.posted.filter(x=>x.film==='golden')).toHaveLength(1);
    expect(mock.posted.filter(x=>x.film==='journal')).toHaveLength(3);
    expect(onReady).toHaveBeenCalledOnce();drawBoothPreview(canvas,prepared,{...design,film:'journal'});
    expect(canvas.dataset.boothDesign).toBe('wide-3:classic:journal');expect(canvas.dataset.boothQuality).toBe('high');
    expect(decodeFrame).toHaveBeenCalledTimes(6);expect(mock.posted.filter(x=>x.operation==='neutral')).toHaveLength(3);
    prepared.dispose();
  });

  it('retake/close terminates pending high worker and cannot publish a late upgrade',async()=>{
    const {canvases}=setup();
    const mock=workerSetup(req=>req.operation==='neutral');
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    const listener=vi.fn();prepared.subscribeUpgrade(listener);prepared.requestUpgrade('natural');
    await vi.waitFor(()=>expect(mock.isHeld()).toBe(true),{timeout:2000});
    prepared.dispose();mock.release();
    await new Promise(resolve=>setTimeout(resolve,20));
    expect(mock.terminate).toHaveBeenCalledOnce();expect(listener).not.toHaveBeenCalled();
    expect(canvases.every(canvas=>canvas.width===0&&canvas.height===0)).toBe(true);
    expect(prepared.highFilmTiles('natural')).toBeNull();
  });

  it('suspends pending background film work during JPEG export and resumes on failure without re-enhancing neutral tiles',async()=>{
    setup();
    let holdOnce=true;
    const mock=workerSetup(req=>{
      if(holdOnce&&req.operation==='film'){holdOnce=false;return true;}return false;
    });
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,true);
    const listener=vi.fn();prepared.subscribeUpgrade(listener);prepared.requestUpgrade('natural');
    await vi.waitFor(()=>expect(prepared.highFilmTiles('natural')).not.toBeNull(),{timeout:2000});
    const neutral=prepared.highFilmTiles('natural');
    prepared.requestUpgrade('journal');
    await vi.waitFor(()=>expect(mock.isHeld()).toBe(true),{timeout:2000});
    prepared.pauseUpgrade();mock.release();
    await new Promise(resolve=>setTimeout(resolve,180));
    expect(mock.terminate).toHaveBeenCalledOnce();expect(prepared.highFilmTiles('natural')).toBe(neutral);
    expect(prepared.highFilmTiles('journal')).toBeNull();
    expect(mock.posted.filter(x=>x.operation==='film')).toHaveLength(1);
    prepared.resumeUpgrade();
    await vi.waitFor(()=>expect(prepared.highFilmTiles('journal')).not.toBeNull(),{timeout:2000});
    expect(mock.posted.filter(x=>x.operation==='neutral')).toHaveLength(3);
    expect(decodeFrame).toHaveBeenCalledTimes(6); // no re-decode/denoise after save failure
    prepared.dispose();
  });

  it('uses a conservative compact touch cache without lowering actual source dimensions',async()=>{
    const {make}=setup();
    vi.stubGlobal('navigator',{maxTouchPoints:1});
    vi.stubGlobal('window',{innerWidth:390,innerHeight:844,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout});
    const mock=workerSetup();
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    expect(prepared.sizes).toEqual(Array.from({length:3},()=>({width:1920,height:1080})));
    expect(prepared.highLimits).toEqual(BOOTH_COMPACT_PREVIEW_LIMITS);
    prepared.requestUpgrade('natural');await vi.waitFor(()=>expect(prepared.highFilmTiles('natural')).not.toBeNull(),{timeout:2000});
    const canvas=make() as unknown as HTMLCanvasElement;
    drawBoothPreview(canvas,prepared,{layout:'wide-3',frame:'classic',film:'natural'});
    expect(Math.max(canvas.width,canvas.height)).toBeLessThanOrEqual(1440);expect(canvas.width*canvas.height).toBeLessThanOrEqual(1_450_000);
    expect(mock.posted.reduce((sum,r)=>sum+r.width*r.height,0)).toBeLessThanOrEqual(1_750_000);
    prepared.dispose();
  });

  it('decodes bounded neutral tiles off-thread in both preview tiers without any UI-thread source decode or readback',async()=>{
    const {get}=setup();
    vi.stubGlobal('OffscreenCanvas',class {});
    vi.stubGlobal('createImageBitmap',vi.fn());
    const mock=workerSetup();
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    expect(mock.posted.filter(r=>r.operation==='decode-neutral')).toHaveLength(3);
    expect(mock.posted.every(r=>r.blob===frame.blob&&r.buffer===undefined)).toBe(true);
    expect(decodeFrame).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled();expect(processBoothPixels).not.toHaveBeenCalled();
    prepared.requestUpgrade('natural');
    await vi.waitFor(()=>expect(prepared.highFilmTiles('natural')).not.toBeNull(),{timeout:2000});
    expect(mock.posted.filter(r=>r.operation==='decode-neutral')).toHaveLength(6);
    expect(decodeFrame).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled();
    prepared.dispose();expect(mock.terminate).toHaveBeenCalledOnce();
  });

  it('preserves the exact fast preview on devices without a safe worker',async()=>{
    const {make}=setup();vi.stubGlobal('Worker',undefined);
    const prepared=await prepareBoothPreviewFrames([frame,frame,frame],new AbortController().signal,false);
    prepared.requestUpgrade('natural');
    await new Promise(resolve=>setTimeout(resolve,150));
    const canvas=make() as unknown as HTMLCanvasElement;
    drawBoothPreview(canvas,prepared,{layout:'wide-3',frame:'classic',film:'natural'});
    expect(canvas.dataset.boothQuality).toBe('fast');expect(decodeFrame).toHaveBeenCalledTimes(3);
    prepared.dispose();
  });
});
