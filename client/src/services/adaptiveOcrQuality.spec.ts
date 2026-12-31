import { describe,it,expect } from 'vitest';
import { normalizeAdaptiveOcrPixels,adaptiveTextBands,mergeAdaptiveConsensus,countAdaptiveConflicts,ADAPTIVE_OCR_VARIANTS } from './adaptiveOcrQuality';
import type { LiveTextLine,LiveTextWord } from './liveTextService';

function word(text:string,x0:number,x1:number,y0=.15,y1=.2,confidence=96):LiveTextWord{return {text,bbox:{x0,x1,y0,y1},confidence};}
function line(...words:LiveTextWord[]):LiveTextLine{return {text:words.map(w=>w.text).join(' '),words,confidence:96,bbox:{x0:Math.min(...words.map(w=>w.bbox.x0)),x1:Math.max(...words.map(w=>w.bbox.x1)),y0:Math.min(...words.map(w=>w.bbox.y0)),y1:Math.max(...words.map(w=>w.bbox.y1))}};}
describe('local adaptive OCR',()=>{
  it('normalizes dim ink against both dark and uneven light backgrounds while leaving flat regions white',()=>{
    const w=180,h=110,raw=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=(y*w+x)*4,base=175+x/4,v=(x>=25&&x<29&&y>20&&y<45)?base-35:base;raw[p]=raw[p+1]=raw[p+2]=v;raw[p+3]=255;}
    const output=normalizeAdaptiveOcrPixels(raw,w,h,false);
    expect(output[(30*w+26)*4]).toBeLessThan(100);expect(output[(30*w+100)*4]).toBeGreaterThan(245);
    const dark=raw.map((v,i)=>i%4===3?v:255-v),inv=normalizeAdaptiveOcrPixels(dark,w,h,true,ADAPTIVE_OCR_VARIANTS[1]);
    expect(inv[(30*w+26)*4]).toBeLessThan(130);expect(inv[(30*w+100)*4]).toBeGreaterThan(245);
  });
  it('finds plausible separated uncovered bands without claiming blank pixels are text',()=>{
    const w=200,h=140,raw=new Uint8ClampedArray(w*h*4).fill(255);
    for(const y0 of [25,80])for(let y=y0;y<y0+10;y++)for(let x=20;x<170;x++)if(x%9<3){const i=(y*w+x)*4;raw[i]=raw[i+1]=raw[i+2]=70;}
    const bands=adaptiveTextBands(raw,w,h,[line(word('known',.08,.87,.16,.26))]);
    expect(bands.map(b=>b.uncovered)).toEqual([false,true]);
    expect(adaptiveTextBands(new Uint8ClampedArray(w*h*4).fill(255),w,h,[])).toEqual([]);
  });
  it('adds only agreed measured words, including a missing one-character Vietnamese word; keeps conflicting numbers',()=>{
    const old=line(word('Không',.1,.22),word('sửa',.29,.35),word('17.500',.37,.45));
    const a=line(word('Không',.1,.22),word('ý',.24,.26),word('sửa',.29,.35),word('77.500',.37,.45));
    const b=line(word('Không',.1,.22),word('ý',.24,.26),word('sửa',.29,.35),word('77.500',.37,.45));
    const merged=mergeAdaptiveConsensus([old],[a],[b]);
    expect(merged[0].text).toBe('Không ý sửa 17.500');
    expect(countAdaptiveConflicts([old],[a],[b])).toBe(1);
    expect(mergeAdaptiveConsensus([old],[a],[line(word('Không',.1,.22),word('sửa',.29,.35))])[0].text).toBe(old.text);
  });
  it('fills missing rows by agreement but never inserts a disputed or low-confidence identifier',()=>{
    const a=line(word('Số',.1,.15),word('lượng',.17,.25),word('32',.27,.33));
    const b=line(word('Số',.1,.15),word('lượng',.17,.25),word('82',.27,.33));
    expect(mergeAdaptiveConsensus([],[a],[b])[0].text).toBe('Số lượng');
    expect(mergeAdaptiveConsensus([],[a],[line(word('Số',.6,.65),word('lượng',.67,.75))])).toEqual([]);
    expect(mergeAdaptiveConsensus([],[line(word('SKU-1',.1,.2,.15,.2,50))],[line(word('SKU-1',.1,.2,.15,.2,50))])).toEqual([]);
  });
});
