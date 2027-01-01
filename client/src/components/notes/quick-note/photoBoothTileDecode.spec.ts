import {afterEach,describe,expect,it,vi} from 'vitest';
import {decodeBoothTilePixels} from './photoBoothTileDecode';

const frame=new Blob(['encoded'],{type:'image/jpeg'});
function setup(){
  const close=vi.fn(),draw=vi.fn(),read=vi.fn(()=>({data:new Uint8ClampedArray(16*12*4),width:16,height:12}));
  const made:Array<{width:number;height:number}>=[],bitmap={close,width:16,height:12};
  class TestOffscreen{
    constructor(public width:number,public height:number){made.push(this);}
    getContext(){return {drawImage:draw,getImageData:read};}
  }
  const create=vi.fn(async()=>bitmap);
  vi.stubGlobal('OffscreenCanvas',TestOffscreen);vi.stubGlobal('createImageBitmap',create);
  return {close,draw,read,made,create,bitmap};
}
afterEach(()=>vi.unstubAllGlobals());
describe('native Photo Booth worker tile decode',()=>{
  it('requests a bounded high-quality resize and releases bitmap and canvas after readback',async()=>{
    const {close,draw,read,made,create,bitmap}=setup();
    const result=await decodeBoothTilePixels(frame,16,12,800);
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(frame,{resizeWidth:16,resizeHeight:12,resizeQuality:'high'});
    expect(draw).toHaveBeenCalledWith(bitmap,0,0,16,12);
    expect(read).toHaveBeenCalledWith(0,0,16,12);
    expect(result.data.length).toBe(768);expect(close).toHaveBeenCalledOnce();
    expect(made[0]).toMatchObject({width:0,height:0});
  });
  it('falls back to ordinary bitmap decoding if the browser rejects resize options',async()=>{
    const {create,close,made}=setup();create.mockRejectedValueOnce(Error('resize unsupported'));
    await decodeBoothTilePixels(frame,16,12,800);
    expect(create).toHaveBeenCalledTimes(2);expect(create).toHaveBeenLastCalledWith(frame);
    expect(close).toHaveBeenCalledOnce();expect(made[0]).toMatchObject({width:0,height:0});
  });
  it('releases allocation on failure and rejects oversized dimensions before touching the decoder',async()=>{
    const {create,made}=setup();create.mockRejectedValue(Error('decoder failed'));
    await expect(decodeBoothTilePixels(frame,100000,100000,800)).rejects.toThrow('Invalid Photo Booth decode');
    expect(made).toHaveLength(0);expect(create).not.toHaveBeenCalled();
    await expect(decodeBoothTilePixels(frame,16,12,800)).rejects.toThrow('decoder failed');
    expect(made[0]).toMatchObject({width:0,height:0});
  });
});
