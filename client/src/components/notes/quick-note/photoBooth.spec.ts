import { describe, expect, it, vi } from 'vitest';
import { boothBounded, boothLayout, composePhotoBooth, polishPortrait, runPhotoBooth } from './photoBooth';
import { balanceBoothPixels, denoiseBoothPixels, processBoothPixels } from './photoBoothPixels';
import { BOOTH_LAYOUTS, BOOTH_FRAMES_STYLES, BOOTH_FILMS, applyBoothFilm, boothFilmCss, DEFAULT_BOOTH_DESIGN } from './photoBoothDesign';
import { CAMERA_MAX_EDGE, CAMERA_MAX_PIXELS } from './cameraCapture';

describe('Photo Booth geometry and cancellation', () => {
  it('bounds each strip and preserves source size without upscaling', () => {
    for (const size of [{width:3839,height:2600},{width:640,height:480},{width:720,height:1280}]) {
      const layout=boothLayout([size,size,size]);
      expect(layout.width).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
      expect(layout.height).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
      expect(layout.width*layout.height).toBeLessThanOrEqual(CAMERA_MAX_PIXELS);
      expect(layout.cell.width).toBeLessThanOrEqual(size.width);
      expect((layout.cell.height*3)+(layout.inset*4)).toBeLessThanOrEqual(layout.height);
    }
    expect(()=>boothLayout([{width:640,height:480}])).toThrow();
  });
  it('aborts the active countdown with no shot, no timer', async () => {
    vi.useFakeTimers();
    try {
      const abort=new AbortController(); const capture=vi.fn();const update=vi.fn();
      const p=runPhotoBooth(abort.signal,capture,update);
      const result=expect(p).rejects.toHaveProperty('name','AbortError');
      await vi.advanceTimersByTimeAsync(500);abort.abort();await result;
      expect(capture).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
    } finally {vi.useRealTimers();}
  });
  it('does not start the next shot if cancelled during hardware capture', async () => {
    vi.useFakeTimers();
    try {
      const abort=new AbortController();let finish!: (v:number)=>void;
      const capture=vi.fn(()=>new Promise<number>(resolve=>{finish=resolve;}));
      const p=runPhotoBooth(abort.signal,capture,()=>{});
      const result=expect(p).rejects.toHaveProperty('name','AbortError');
      await vi.advanceTimersByTimeAsync(3000);abort.abort();finish(1);await result;
      expect(capture).toHaveBeenCalledOnce();
    } finally {vi.useRealTimers();}
  });
});
describe('bounded portrait polish',()=>{
  it('leaves neutral paper, saturated color, sharp boundaries and peripheral warm pixels unchanged',()=>{
    const width=20,height=20;const pixels=new Uint8ClampedArray(width*height*4);
    for(let i=0;i<pixels.length;i+=4) pixels.set([190,160,135,255],i);
    const center=(10*width+10)*4, edge=(10*width+7)*4, outer=(1*width+1)*4, paper=(10*width+12)*4;
    pixels.set([200,170,145,255],center); // subtle tone variation
    pixels.set([210,180,155,255],outer);
    pixels.set([25,25,25,255],edge);
    pixels.set([240,240,240,255],paper);
    const original=pixels.slice();
    expect(polishPortrait(pixels,width,height)).toBe(true);
    expect(pixels[center]).toBeLessThan(original[center]);
    for(const offset of [outer,edge,paper]) expect(pixels.slice(offset,offset+4)).toEqual(original.slice(offset,offset+4));
    for(let i=0;i<pixels.length;i+=4) {
      expect(Math.abs(pixels[i]-original[i])).toBeLessThanOrEqual(4);
      expect(pixels[i+3]).toBe(original[i+3]);
    }
  });
  it('never alters monochrome document content',()=>{
    const data=new Uint8ClampedArray(20*20*4);
    for(let i=0;i<data.length;i+=4) data.set(i%12===0?[20,20,20,255]:[244,244,244,255],i);
    const original=data.slice();
    expect(polishPortrait(data,20,20)).toBe(false);
    expect(data).toEqual(original);
  });
});

describe('Photo Booth strip encoding', () => {
  it('draws all three frames separately in order, releases decoders, and emits a single high-quality JPEG', async () => {
    const bitmaps=Array.from({length:3},()=>({close:vi.fn()}));
    const bitmap=vi.fn(async(_blob:Blob)=>bitmaps.shift());
    const original=[...bitmaps];const draw=vi.fn();const fill=vi.fn();
    const toBlob=vi.fn((callback:(value:Blob)=>void)=>callback(new Blob(['strip'],{type:'image/jpeg'})));
    const canvas={width:0,height:0,getContext:()=>({fillRect:fill,drawImage:draw}),toBlob};
    vi.stubGlobal('createImageBitmap',bitmap);vi.stubGlobal('document',{createElement:()=>canvas});
    try {
      const frames=Array.from({length:3},(_,i)=>({width:640,height:480,blob:new Blob([String(i)],{type:'image/jpeg'}),source:'still' as const,sharpened:true}));
      const strip=await composePhotoBooth(frames,new AbortController().signal,false);
      const layout=boothLayout(frames);
      expect(bitmap.mock.calls.map(call=>call[0])).toEqual(frames.map(frame=>frame.blob));
      expect(draw.mock.calls).toEqual(original.map((image,i)=>[image,layout.inset,layout.inset+i*(layout.cell.height+layout.inset),layout.cell.width,layout.cell.height]));
      expect(original.every(image=>image.close.mock.calls.length===1)).toBe(true);
      expect(toBlob).toHaveBeenCalledWith(expect.any(Function),'image/jpeg',0.97);
      expect(strip.width).toBe(layout.width);expect(strip.height).toBe(layout.height);
      expect(strip.source).toBe('still');
      expect(canvas.width).toBe(0);expect(canvas.height).toBe(0);
    } finally {vi.unstubAllGlobals();}
  });
  it('aborts late decoding, releases its image and never encodes a stale strip', async () => {
    const abort=new AbortController();let finish!:(bitmap:{close:()=>void})=>void;
    const bitmap=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
    const close=vi.fn(),toBlob=vi.fn(),draw=vi.fn();
    const canvas={width:0,height:0,getContext:()=>({fillRect:vi.fn(),drawImage:draw}),toBlob};
    vi.stubGlobal('createImageBitmap',bitmap);vi.stubGlobal('document',{createElement:()=>canvas});
    try {
      const frames=Array.from({length:3},()=>({width:640,height:480,blob:new Blob(['frame'],{type:'image/jpeg'}),source:'video' as const,sharpened:true}));
      const result=composePhotoBooth(frames,abort.signal,false);
      const rejection=expect(result).rejects.toHaveProperty('name','AbortError');
      abort.abort();finish({close});await rejection;
      expect(close).toHaveBeenCalledOnce();expect(draw).not.toHaveBeenCalled();expect(toBlob).not.toHaveBeenCalled();
      expect(canvas.width).toBe(0);expect(canvas.height).toBe(0);
    } finally {vi.unstubAllGlobals();}
  });
});

describe('Studio designs',()=>{
  it('supports fourteen layouts, twenty-three frames and at least thirty distinct film choices',()=>{
    expect(BOOTH_LAYOUTS).toHaveLength(14);expect(BOOTH_FRAMES_STYLES).toHaveLength(23);expect(BOOTH_FILMS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(BOOTH_FILMS.map(f=>boothFilmCss(f.id))).size).toBe(BOOTH_FILMS.length);
    expect(new Set(BOOTH_LAYOUTS.map(item=>item.id)).size).toBe(14);
    expect(new Set(BOOTH_FRAMES_STYLES.map(item=>item.id)).size).toBe(23);
  });
  it('fits every frame/layout combination in the safe output geometry in portrait and landscape',()=>{
    for(const layout of BOOTH_LAYOUTS)for(const frame of BOOTH_FRAMES_STYLES)for(const source of [{width:2560,height:1920},{width:720,height:1280}]){
      const sizes=Array.from({length:layout.count},()=>source);
      const result=boothLayout(sizes,{layout:layout.id,frame:frame.id,film:'natural'});
      expect(result.cells).toHaveLength(layout.count);
      expect(result.width).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
      expect(result.height).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
      expect(result.width*result.height).toBeLessThanOrEqual(CAMERA_MAX_PIXELS);
      result.cells.forEach((cell,index)=>{
        expect(cell.left+cell.width).toBeLessThanOrEqual(result.width);
        expect(cell.top+cell.height+result.footer).toBeLessThanOrEqual(result.height);
        expect(cell.width).toBeLessThanOrEqual(source.width);
        for(const other of result.cells.slice(0,index)){
          expect(cell.left>=other.left+other.width||cell.top>=other.top+other.height||other.left>=cell.left+cell.width||other.top>=cell.top+cell.height).toBe(true);
        }
      });
    }
  });
  it('provides distinct asymmetric hero compositions across every exposure count',()=>{
    for(const count of [3,4,6]){
      const choices=BOOTH_LAYOUTS.filter(item=>item.count===count);
      const asymmetric=choices.filter(item=>item.tiles.some(tile=>tile.columns>1||tile.rows>1));
      expect(asymmetric.length).toBeGreaterThanOrEqual(2);
      for(const item of asymmetric){
        const sizes=Array.from({length:count},()=>({width:1280,height:960}));
        const result=boothLayout(sizes,{layout:item.id,frame:'champagne',film:'natural'});
        const areas=result.cells.map(cell=>cell.width*cell.height);
        expect(Math.max(...areas)).toBeGreaterThan(Math.min(...areas)*3);
      }
    }
  });
  it('uses the same geometry for a lightweight canvas preview, even with mixed orientations',()=>{
    for(const item of BOOTH_LAYOUTS){
      const sizes=Array.from({length:item.count},(_,i)=>i%2===0?{width:1440,height:1080}:{width:1080,height:1920});
      const design={layout:item.id,frame:'sakura' as const,film:'natural' as const};
      const full=boothLayout(sizes,design),preview=boothLayout(sizes,design,{maxEdge:480,maxPixels:180000});
      expect(Math.max(preview.width,preview.height)).toBeLessThanOrEqual(480);
      expect(preview.width*preview.height).toBeLessThanOrEqual(180000);
      expect(preview.cells).toHaveLength(full.cells.length);
      preview.cells.forEach((cell,i)=>{
        const original=full.cells[i];
        expect(Math.abs(cell.left/preview.width-original.left/full.width)).toBeLessThan(.035);
        expect(Math.abs(cell.top/preview.height-original.top/full.height)).toBeLessThan(.035);
        expect(Math.abs(cell.width/preview.width-original.width/full.width)).toBeLessThan(.035);
        expect(Math.abs(cell.height/preview.height-original.height/full.height)).toBeLessThan(.035);
      });
    }
  });
  it('preserves opacity, natural original, and produces a neutral monochrome conversion',()=>{
    const source=new Uint8ClampedArray([200,140,90,255,10,20,230,0]);
    const natural=source.slice();applyBoothFilm(natural,'natural');expect(natural).toEqual(source);
    const mono=source.slice();applyBoothFilm(mono,'mono');expect(mono[0]).toBe(mono[1]);expect(mono[1]).toBe(mono[2]);
    expect(mono.slice(4)).toEqual(source.slice(4));expect(mono[3]).toBe(255);
    const warm=source.slice();applyBoothFilm(warm,'golden');expect(warm).not.toEqual(source);expect(warm[3]).toBe(255);
  });
  it('uses the same pixel pipeline for worker and supported local fallback',()=>{
    const pixels=new Uint8ClampedArray([230,120,80,255,1,2,3,0]);
    const result=processBoothPixels(pixels,{width:2,height:1,portrait:true,sharpen:true,film:'mono'});
    expect(result.changed).toBe(true);expect(result.sharpened).toBe(false);
    expect(pixels[0]).toBe(pixels[1]);expect(pixels[1]).toBe(pixels[2]);expect(pixels.slice(4)).toEqual(new Uint8ClampedArray([1,2,3,0]));
  });
  it('times out a hung capture and clears the timer',async()=>{
    vi.useFakeTimers();try{
      const abort=new AbortController();
      const pending=boothBounded(new Promise(()=>{}),abort.signal,3000);
      const rejected=expect(pending).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(3000);await rejected;expect(vi.getTimerCount()).toBe(0);
    }finally{vi.useRealTimers();}
  });
  it('takes exactly the chosen count and never more',async()=>{
    vi.useFakeTimers();try{
      const shot=vi.fn(async()=>1);
      const p=runPhotoBooth(new AbortController().signal,shot,()=>{},4);
      await vi.advanceTimersByTimeAsync(12000);
      expect(await p).toHaveLength(4);expect(shot).toHaveBeenCalledTimes(4);
      expect(DEFAULT_BOOTH_DESIGN.layout).toBe('strip-3');
    }finally{vi.useRealTimers();}
  });
});

describe('Edge-preserving shadow noise reduction',()=>{
  const width=64,height=48;
  function noisy(){
    const p=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const base=x<width/2?74:180,noise=((Math.imul(x+1,71)^Math.imul(y+3,91))%13)-6;
      p.set([base+noise,base+noise,base+noise,255],(y*width+x)*4);
    }return p;
  }
  function shadowMse(p:Uint8ClampedArray){
    let squared=0,n=0;
    for(let y=2;y<height-2;y++)for(let x=2;x<width/2-2;x++){squared+=(p[(y*width+x)*4]-74)**2;n++;}
    return squared/n;
  }
  it('reduces known synthetic low-light noise without blurring the steep step edge',()=>{
    const p=noisy(),before=p.slice(),mse0=shadowMse(p);
    expect(denoiseBoothPixels(p,width,height)).toBe(true);
    expect(shadowMse(p)).toBeLessThan(mse0*.8);
    for(let y=1;y<height-1;y++)for(const x of [width/2-1,width/2]){
      const i=(y*width+x)*4;expect(p.slice(i,i+4)).toEqual(before.slice(i,i+4));
    }
  });
  it('the full sharpen/denoise chain still reduces overall shadow noise',()=>{
    const p=noisy(),mse0=shadowMse(p);
    const result=processBoothPixels(p,{width,height,portrait:false,sharpen:true,film:'natural'});
    expect(result.denoised).toBe(true);
    expect(shadowMse(p)).toBeLessThan(mse0);
  });
  it('leaves flat regions, high-contrast detail and alpha unchanged',()=>{
    const p=new Uint8ClampedArray(16*16*4);
    for(let i=0;i<p.length;i+=4)p.set([90,90,90,255],i);
    p.set([250,250,250,255],(8*16+8)*4);
    p.set([100,65,155,120],(3*16+3)*4);
    const before=p.slice();
    expect(denoiseBoothPixels(p,16,16)).toBe(false);
    expect(p).toEqual(before);
  });
});

it('runs a selected countdown for each exposure without drift from the prior capture',async()=>{
  vi.useFakeTimers();
  try{
    const captures:number[]=[];
    const p=runPhotoBooth(new AbortController().signal,async()=>{captures.push(Date.now());return captures.length;},()=>{},3,2);
    await vi.advanceTimersByTimeAsync(1999);expect(captures).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(4001);expect(await p).toEqual([1,2,3]);
    expect(captures[1]-captures[0]).toBe(2000);expect(captures[2]-captures[1]).toBe(2000);
  }finally{vi.useRealTimers();}
});

describe('Subtle automatic scene balance',()=>{
  it('lifts a genuinely dark frame without raising pure black or changing alpha',()=>{
    const p=new Uint8ClampedArray(16*16*4);
    for(let i=0;i<p.length;i+=4)p.set([44,40,37,255],i);
    p.set([0,0,0,255],0);p.set([20,20,20,120],4);
    expect(balanceBoothPixels(p,16,16)).toBe(true);
    expect(p[8]).toBeGreaterThan(44);expect(p[8]).toBeLessThanOrEqual(51);
    expect(p.slice(0,8)).toEqual(new Uint8ClampedArray([0,0,0,255,20,20,20,120]));
  });
  it('leaves correctly exposed neutral or saturated scenes unchanged',()=>{
    for(const rgb of [[150,150,150,255],[224,94,33,255]]){
      const p=new Uint8ClampedArray(16*16*4);
      for(let i=0;i<p.length;i+=4)p.set(rgb,i);
      const orig=p.slice();expect(balanceBoothPixels(p,16,16)).toBe(false);expect(p).toEqual(orig);
    }
  });
  it('corrects only a limited cast with enough neutral evidence, protecting saturated colors',()=>{
    const p=new Uint8ClampedArray(16*16*4);
    for(let i=0;i<256;i++){
      const v=80+(i%16)*6;
      p.set([v+8,v,v-8,255],i*4);
    }
    p.set([215,89,32,255],0);
    const prior=p.slice();
    expect(balanceBoothPixels(p,16,16)).toBe(true);
    expect(p[4]-p[6]).toBeLessThan(prior[4]-prior[6]);
    expect(p.slice(0,4)).toEqual(prior.slice(0,4));
  });
});

describe('Photo Booth failed-shot recovery',()=>{
  it('retains each completed exposure, resumes at shot three and never repeats the first two',async()=>{
    vi.useFakeTimers();try{
      const retained:number[]=[];const fail=vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockRejectedValueOnce(new Error('frame unavailable'));
      const progress=vi.fn();
      const first=runPhotoBooth(new AbortController().signal,fail,progress,6,5,{onFrame:(frame,index)=>{expect(index).toBe(retained.length);retained.push(frame);}});
      const rejection=expect(first).rejects.toThrow('frame unavailable');
      await vi.advanceTimersByTimeAsync(15000);await rejection;
      expect(retained).toEqual([1,2]);expect(fail).toHaveBeenCalledTimes(3);
      const resume=vi.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(4).mockResolvedValueOnce(5).mockResolvedValueOnce(6);
      progress.mockClear();
      const second=runPhotoBooth(new AbortController().signal,resume,progress,6,5,{initialFrames:retained,onFrame:(frame,index)=>{expect(index).toBe(retained.length);retained.push(frame);}});
      await vi.advanceTimersByTimeAsync(20000);
      expect(await second).toEqual([1,2,3,4,5,6]);expect(retained).toEqual([1,2,3,4,5,6]);
      expect(progress.mock.calls[0]).toEqual([3,5]);expect(resume).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);
    }finally{vi.useRealTimers();}
  });
  it('only retries an explicitly approved error, with a full new countdown and one completed frame',async()=>{
    vi.useFakeTimers();try{
      const capture=vi.fn().mockRejectedValueOnce(new Error('frame unavailable')).mockResolvedValueOnce(3);
      const retry=vi.fn(()=>true),progress=vi.fn(),onFrame=vi.fn();
      const pending=runPhotoBooth(new AbortController().signal,capture,progress,3,2,{initialFrames:[1,2],shouldRetry:retry,onFrame});
      await vi.advanceTimersByTimeAsync(2000);expect(capture).toHaveBeenCalledTimes(1);expect(onFrame).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1999);expect(capture).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);expect(await pending).toEqual([1,2,3]);
      expect(retry).toHaveBeenCalledTimes(1);expect(retry.mock.calls[0][1]).toBe(2);
      expect(progress.mock.calls).toEqual([[3,2],[3,1],[3,0],[3,2],[3,1],[3,0]]);
      expect(onFrame).toHaveBeenCalledExactlyOnceWith(3,2);
    }finally{vi.useRealTimers();}
  });
  it('never retries a timed out hardware operation even if the caller asks',async()=>{
    vi.useFakeTimers();try{
      const capture=vi.fn(()=>new Promise<number>(()=>{})),retry=vi.fn(()=>true),onFrame=vi.fn();
      const pending=runPhotoBooth(new AbortController().signal,capture,()=>{},3,2,{shouldRetry:retry,onFrame});
      const rejection=expect(pending).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(18000);await rejection;
      expect(capture).toHaveBeenCalledOnce();expect(onFrame).not.toHaveBeenCalled();expect(retry).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
    }finally{vi.useRealTimers();}
  });
});
