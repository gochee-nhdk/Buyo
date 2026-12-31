import { describe, expect, it, vi } from 'vitest';
import { boothLayout, composePhotoBooth, polishPortrait, runPhotoBooth } from './photoBooth';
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
