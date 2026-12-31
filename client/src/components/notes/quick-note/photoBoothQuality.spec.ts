import { describe, expect, it } from 'vitest';
import { balanceBoothPixels, denoiseBoothPixels, polishPortrait, processBoothPixels, sharpenBoothPixels } from './photoBoothPixels';

const image=(width:number,height:number,pixel:(x:number,y:number)=>readonly number[])=>{
  const out=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)out.set(pixel(x,y),(y*width+x)*4);
  return out;
};
const at=(data:Uint8ClampedArray,width:number,x:number,y:number)=>Array.from(data.slice((y*width+x)*4,(y*width+x)*4+4));

describe('BuyoBooth conservative photographic enhancement',()=>{
  it('raises underexposed mixed scenes without flattening bright lamps or changing a transparent pixel',()=>{
    const width=80,height=64;
    // More than a tenth of the frame is bright light; the median subject is dark.
    const pixels=image(width,height,(x,y)=>x>54?[248,242,235,255]:x<5?[0,0,0,255]:x===20&&y===10?[50,60,70,122]:[56,48,42,255]);
    const original=pixels.slice();
    expect(balanceBoothPixels(pixels,width,height)).toBe(true);
    const subject=at(pixels,width,30,30),before=at(original,width,30,30);
    expect(subject[0]).toBeGreaterThan(before[0]);
    expect(subject[0]).toBeLessThanOrEqual(Math.round(before[0]*1.16));
    expect(at(pixels,width,70,30)).toEqual(at(original,width,70,30));
    expect(at(pixels,width,1,30)).toEqual([0,0,0,255]);
    expect(at(pixels,width,20,10)).toEqual([50,60,70,122]);
    expect(subject[0]/subject[1]).toBeCloseTo(before[0]/before[1],1);
  });

  it('does not invent neutral balance in a saturated intentional warm scene',()=>{
    const width=80,height=64;
    const pixels=image(width,height,(x)=>[210+Math.floor(x/10),100+Math.floor(x/8),38,255]);
    const original=pixels.slice();
    expect(balanceBoothPixels(pixels,width,height)).toBe(false);
    expect(pixels).toEqual(original);
  });

  it('reduces a consistent mild color cast across tonal bands, without altering saturated detail',()=>{
    const width=80,height=64;
    const pixels=image(width,height,(x,y)=>{
      if(x===10&&y===10)return [220,70,30,255];
      const v=58+Math.floor(x*1.85);
      return [v+10,v,v-10,255];
    });
    const original=pixels.slice();
    expect(balanceBoothPixels(pixels,width,height)).toBe(true);
    const post=at(pixels,width,30,30),before=at(original,width,30,30);
    expect(post[0]-post[2]).toBeLessThan(before[0]-before[2]);
    expect(post[0]-post[2]).toBeGreaterThanOrEqual(10);
    expect(at(pixels,width,10,10)).toEqual([220,70,30,255]);
  });

  it('does not mistake chroma flicker in low light for an edge, while retaining steep boundaries',()=>{
    const width=64,height=64;
    const noisy=image(width,height,(x,y)=>{
      const n=((x+y)&1)?10:-10;
      return x<32?[68+n,72,76-n,255]:[186,190,194,255];
    });
    const original=noisy.slice();
    const mse=(p:Uint8ClampedArray)=>{
      let err=0,n=0;
      for(let y=2;y<height-2;y++)for(let x=2;x<width/2-2;x++){
        const i=(y*width+x)*4;err+=(p[i]-68)**2+(p[i+2]-76)**2;n+=2;
      }
      return err/n;
    };
    expect(denoiseBoothPixels(noisy,width,height)).toBe(true);
    expect(mse(noisy)).toBeLessThan(mse(original)*.85);
    for(let y=1;y<height-1;y++)for(const x of [31,32])expect(at(noisy,width,x,y)).toEqual(at(original,width,x,y));
  });

  it('polishes two off-center warm areas without hue alteration, strong-edge smoothing, or peripheral changes',()=>{
    const width=100,height=64;
    const pixels=image(width,height,(x,y)=>{
      if(x<4||x>95)return [190,155,128,255];
      if(x===24&&y===32)return [149,117,98,255];
      if(x===75&&y===32)return [201,175,153,255];
      if(x<46)return [139,107,88,255];
      if(x>54)return [191,165,143,255];
      return [28,28,28,255];
    });
    const original=pixels.slice();
    expect(polishPortrait(pixels,width,height)).toBe(true);
    for(const x of [24,75]){
      const p=at(pixels,width,x,32),o=at(original,width,x,32);
      expect(p[0]).toBeLessThan(o[0]);
      expect(p[0]-p[1]).toBe(o[0]-o[1]);expect(p[1]-p[2]).toBe(o[1]-o[2]);
    }
    for(const x of [2,46,54,97])expect(at(pixels,width,x,32)).toEqual(at(original,width,x,32));
    for(let i=0;i<pixels.length;i+=4)for(let c=0;c<3;c++)expect(Math.abs(pixels[i+c]-original[i+c])).toBeLessThanOrEqual(4);
  });

  it('sharpens moderate texture, does not sharpen white/black steep edges and never changes alpha',()=>{
    const width=64,height=64;
    const pixels=image(width,height,(x,y)=>{
      if(x<10)return [10,10,10,255];
      if(x<20)return [246,246,246,255];
      if(x===36&&y===32)return [176,160,143,255];
      if(x===48&&y===32)return [220,100,40,110];
      return [154,138,121,255];
    });
    const original=pixels.slice();
    expect(sharpenBoothPixels(pixels,width,height)).toBe(true);
    expect(at(pixels,width,36,32)[0]).toBeGreaterThan(at(original,width,36,32)[0]);
    for(let y=1;y<height-1;y++)for(const x of [9,10,19,20])expect(at(pixels,width,x,y)).toEqual(at(original,width,x,y));
    expect(at(pixels,width,48,32)).toEqual(at(original,width,48,32));
    expect(pixels.every((v,i)=>i%4===3?v===original[i]:true)).toBe(true);
  });

  it('returns a deterministic neutral result, no synthetic alpha, and no invented detail for a flat frame',()=>{
    const width=32,height=32;
    const original=image(width,height,()=>[145,145,145,255]);
    const clone=original.slice(),second=original.slice();
    const options={width,height,portrait:true,sharpen:true,film:'natural'} as const;
    expect(processBoothPixels(clone,options).changed).toBe(false);
    expect(clone).toEqual(original);expect(processBoothPixels(second,options).changed).toBe(false);expect(second).toEqual(clone);
  });
});
