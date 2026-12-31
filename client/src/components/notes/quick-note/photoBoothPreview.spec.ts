import { afterEach,describe,expect,it,vi } from 'vitest';
import { drawBoothPreview,prepareBoothPreviewFrames } from './photoBoothPreview';
import { decodeFrame } from './photoBooth';
import { processBoothPixels } from './photoBoothPixels';
import { applyBoothFilm } from './photoBoothDesign';
vi.mock('./photoBooth',async importOriginal=>({...await importOriginal<typeof import('./photoBooth')>(),decodeFrame:vi.fn(async()=>({image:{} as CanvasImageSource,release:vi.fn()}))}));
vi.mock('./photoBoothPixels',async importOriginal=>({...await importOriginal<typeof import('./photoBoothPixels')>(),processBoothPixels:vi.fn(()=>({changed:false,sharpened:false,denoised:false}))}));
vi.mock('./photoBoothDesign',async importOriginal=>({...await importOriginal<typeof import('./photoBoothDesign')>(),applyBoothFilm:vi.fn()}));
const frame={width:1920,height:1080,source:'video' as const,sharpened:false,blob:new Blob(['test'],{type:'image/jpeg'})};
function setup(){
  const draw=vi.fn(), put=vi.fn(),get=vi.fn((x:number,y:number,w:number,h:number)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}));
  const make=()=>({width:0,height:0,dataset:{},getContext:()=>({fillRect:vi.fn(),drawImage:draw,getImageData:get,putImageData:put,save:vi.fn(),restore:vi.fn()})});
  vi.stubGlobal('document',{createElement:vi.fn(make)});
  vi.stubGlobal('ImageData',class {constructor(public data:Uint8ClampedArray,public width:number,public height:number){}});
  return {draw,put,get,make};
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
