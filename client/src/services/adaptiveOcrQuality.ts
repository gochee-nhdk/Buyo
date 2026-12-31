import type { LiveTextLine, LiveTextWord } from './liveTextService';

export interface AdaptiveTextBand {
  x0:number; y0:number; x1:number; y1:number; uncovered:boolean;
}
export const ADAPTIVE_OCR_VARIANTS = [
  { radiusFactor: 40, gain: 7, threshold: 2 },
  { radiusFactor: 32, gain: 6, threshold: 2 },
] as const;

/** Bounded original-pixel, local-background normalization. A separable box
 * filter tracks illumination instead of crushing faint strokes with global
 * contrast. It is not super-resolution: absent detail cannot be recreated. */
export function normalizeAdaptiveOcrPixels(rgba:Uint8ClampedArray,width:number,height:number,
  invert:boolean,variant:{radiusFactor:number;gain:number;threshold:number}=ADAPTIVE_OCR_VARIANTS[0]):Uint8ClampedArray {
  const size=width*height;
  if(width<1||height<1||rgba.length<size*4||size>4_000_000) return new Uint8ClampedArray();
  const gray=new Uint8Array(size), horizontal=new Uint8Array(size);
  for(let i=0;i<size;i++){
    const at=i*4,v=Math.round(rgba[at]*.299+rgba[at+1]*.587+rgba[at+2]*.114);
    gray[i]=invert?255-v:v;
  }
  const radius=Math.max(6,Math.min(28,Math.round(Math.min(width,height)/variant.radiusFactor)));
  const kernel=radius*2+1;
  for(let y=0;y<height;y++){
    const offset=y*width;let sum=0;
    for(let x=-radius;x<=radius;x++)sum+=gray[offset+Math.max(0,Math.min(width-1,x))];
    for(let x=0;x<width;x++){
      horizontal[offset+x]=Math.round(sum/kernel);
      sum+=gray[offset+Math.min(width-1,x+radius+1)]-gray[offset+Math.max(0,x-radius)];
    }
  }
  const out=new Uint8ClampedArray(size*4);
  for(let x=0;x<width;x++){
    let sum=0;
    for(let y=-radius;y<=radius;y++)sum+=horizontal[Math.max(0,Math.min(height-1,y))*width+x];
    for(let y=0;y<height;y++){
      const i=y*width+x,at=i*4;
      const ink=Math.max(0,sum/kernel-gray[i]-variant.threshold);
      out[at]=out[at+1]=out[at+2]=255-Math.min(255,ink*variant.gain);out[at+3]=255;
      sum+=horizontal[Math.min(height-1,y+radius+1)*width+x]-horizontal[Math.max(0,y-radius)*width+x];
    }
  }
  return out;
}

/** Text-like horizontal bands are a coverage heuristic, not proof that
 * arbitrary photographs contain readable text. Count only separated rows of
 * ink of plausible glyph size; use actual word boxes to estimate gaps. */
export function adaptiveTextBands(pixels:Uint8ClampedArray,width:number,height:number,
  lines:readonly LiveTextLine[]):AdaptiveTextBand[] {
  if(width<64||height<64||pixels.length<width*height*4)return [];
  const covered=new Uint8Array(width*height);
  for(const line of lines)for(const word of line.words){
    const b=word.bbox,x0=Math.max(0,Math.floor(b.x0*width)-2),x1=Math.min(width,Math.ceil(b.x1*width)+2);
    for(let y=Math.max(0,Math.floor(b.y0*height)-2);y<Math.min(height,Math.ceil(b.y1*height)+2);y++){
      covered.fill(1,y*width+x0,y*width+x1);
    }
  }
  const rowInk=new Uint32Array(height),rowMissing=new Uint32Array(height);
  const rowMin=new Int32Array(height).fill(width),rowMax=new Int32Array(height);
  for(let y=2;y<height-2;y++)for(let x=2;x<width-2;x++){
    const i=y*width+x;
    if(pixels[i*4]<180){
      rowInk[y]++;if(!covered[i])rowMissing[y]++;
      rowMin[y]=Math.min(rowMin[y],x);rowMax[y]=Math.max(rowMax[y],x);
    }
  }
  const bands:AdaptiveTextBand[]=[];
  const minInk=Math.max(5,Math.floor(width*.005));
  for(let y=2;y<height-2;){
    if(rowInk[y]<minInk){y++;continue;}
    const start=y;let end=y,last=y,x0=width,x1=0,ink=0,missing=0;
    while(y<height-2&&y-last<=4){
      if(rowInk[y]>=minInk){
        last=y;end=y+1;x0=Math.min(x0,rowMin[y]);x1=Math.max(x1,rowMax[y]+1);
        ink+=rowInk[y];missing+=rowMissing[y];
      }
      y++;
    }
    const bw=x1-x0,bh=end-start,density=ink/Math.max(1,bw*bh);
    if(bh<5||bh>Math.min(120,height*.18)||bw<Math.max(24,bh*1.8)||density<.025||density>.66)continue;
    bands.push({x0,y0:start,x1,y1:end,uncovered:missing/Math.max(1,ink)>.28});
  }
  return bands;
}

const bboxOverlap=(a:LiveTextLine['bbox'],b:LiveTextLine['bbox'])=>{
  const inter=Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0))*Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
  return inter/Math.max(1e-9,Math.min((a.x1-a.x0)*(a.y1-a.y0),(b.x1-b.x0)*(b.y1-b.y0)));
};
const normalized=(s:string)=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
const trustworthyWord=(word:LiveTextWord)=>Number.isFinite(word.confidence)&&
  (word.confidence??0)>=(/\d/u.test(word.text)?88:75);
const sameWord=(a:LiveTextWord,b:LiveTextWord)=>normalized(a.text)===normalized(b.text)&&bboxOverlap(a.bbox,b.bbox)>=.35;
function fromWords(words:LiveTextWord[]):LiveTextLine {
  const sorted=[...words].sort((a,b)=>a.bbox.x0-b.bbox.x0);
  return {text:sorted.map(w=>w.text).join(' '),words:sorted,
    bbox:{x0:Math.min(...sorted.map(w=>w.bbox.x0)),y0:Math.min(...sorted.map(w=>w.bbox.y0)),
      x1:Math.max(...sorted.map(w=>w.bbox.x1)),y1:Math.max(...sorted.map(w=>w.bbox.y1))},
    confidence:sorted.reduce((sum,w)=>sum+(w.confidence??0),0)/sorted.length};
}

/** Two-reconstruction word consensus with independent measured geometry.
 * Preserve all existing tokens on conflict; accept only jointly observed
 * words to fill gaps, including single-character Vietnamese words. The
 * output may remain partial when the two readers disagree. */
export function mergeAdaptiveConsensus(base:readonly LiveTextLine[],first:readonly LiveTextLine[],
  second:readonly LiveTextLine[]):LiveTextLine[]{
  const result=[...base];
  for(const a of first){
    const b=second.find(l=>bboxOverlap(l.bbox,a.bbox)>=.55);
    if(!b)continue;
    const agreed=a.words.filter(w=>trustworthyWord(w)&&b.words.some(other=>trustworthyWord(other)&&sameWord(w,other)));
    if(agreed.length===0)continue;
    const overlaps=result.filter(l=>bboxOverlap(l.bbox,a.bbox)>=.24);
    if(overlaps.length===0){
      if(agreed.length>=2&&agreed.length>=Math.ceil(a.words.length*.5)||
        agreed.length===1&&a.words.length===1&&(agreed[0].confidence??0)>=94){
        result.push(fromWords(agreed));
      }
      continue;
    }
    if(overlaps.length!==1)continue;
    const old=overlaps[0];
    // At least one original word must corroborate the same spatial line.
    // Do not fuse unrelated labels or a neighboring column.
    if(!old.words.some(w=>agreed.some(other=>sameWord(w,other))))continue;
    const additions=agreed.filter(w=>!result.some(line=>line.words.some(existing=>bboxOverlap(w.bbox,existing.bbox)>=.20)));
    if(additions.length)result[result.indexOf(old)]=fromWords([...old.words,...additions]);
  }
  return result;
}

/** Count measured, high-confidence two-pass alternatives that conflict with
 * the retained original token; never silently replace a digit or identifier. */
export function countAdaptiveConflicts(base:readonly LiveTextLine[],first:readonly LiveTextLine[],
  second:readonly LiveTextLine[]):number {
  const candidates=first.flatMap(l=>l.words).filter(trustworthyWord);
  const independent=second.flatMap(l=>l.words).filter(trustworthyWord);
  return base.flatMap(l=>l.words).filter(old=>candidates.some(c=>normalized(c.text)!==normalized(old.text)&&
    bboxOverlap(c.bbox,old.bbox)>=.65&&independent.some(other=>sameWord(c,other)))).length;
}
