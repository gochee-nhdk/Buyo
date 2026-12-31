import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas,loadImage } from '@napi-rs/canvas';
import { createWorker,OEM,PSM } from 'tesseract.js';
import { extractTesseractLines, type LiveTextLine } from '../src/services/liveTextService';
import { normalizeAdaptiveOcrPixels,ADAPTIVE_OCR_VARIANTS,adaptiveTextBands,mergeAdaptiveConsensus,countAdaptiveConflicts } from '../src/services/adaptiveOcrQuality';
const fixture=fileURLToPath(new URL('../../docs/qa/ocr-v23/',import.meta.url));
const langPath=process.env.OCR_BENCH_LANG_PATH;
if(!langPath||!fs.existsSync(path.join(langPath,'vie.traineddata.gz'))||!fs.existsSync(path.join(langPath,'eng.traineddata.gz')))throw new Error('Set OCR_BENCH_LANG_PATH to existing local gzip language files');
const name=process.argv[2]??'dark';
if(!['dark','blur','hand','printed'].includes(name))throw new Error('Choose dark, blur, hand or printed');
const img=await loadImage(path.join(fixture,name+'.png'));
const gt=JSON.parse(fs.readFileSync(path.join(fixture,name+'-gt.json'),'utf8')) as {text:string,bbox:number[]}[];
const scale=Math.min(2,2000/Math.max(img.width,img.height)),w=Math.round(img.width*scale),h=Math.round(img.height*scale),pad=16;
const orig=createCanvas(img.width,img.height),oc=orig.getContext('2d');oc.drawImage(img,0,0);
const rgba=oc.getImageData(0,0,img.width,img.height).data;
const edit=(a:string[],b:string[])=>{
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const r=[i];for(let j=1;j<=b.length;j++)r.push(Math.min(r[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1])));prev=r;}return prev[b.length];
};
const metrics=(lines:LiveTextLine[])=>{
 const words=lines.flatMap(l=>l.words);const used=new Set<number>();let ce=0,we=0,chars=0,ws=0,recall=0,exact=0;const predictions=[];
 for(const g of gt){
  const [x0,y0,x1,y1]=g.bbox;
  const matches=words.map((word,i)=>({word,i,x:(word.bbox.x0+word.bbox.x1)/2*img.width,y:(word.bbox.y0+word.bbox.y1)/2*img.height}))
    .filter(v=>v.x>=x0-5&&v.x<=x1+5&&v.y>=y0-5&&v.y<=y1+5).sort((a,b)=>a.x-b.x);
  matches.forEach(v=>used.add(v.i));
  const t=matches.map(v=>v.word.text).join(' ').normalize('NFC'),e=g.text.normalize('NFC');
  ce+=edit([...e],[...t]);we+=edit(e.split(/\s+/),t?t.split(/\s+/):[]);chars+=[...e].length;ws+=e.split(/\s+/).length;
  if(t)recall++;if(t===e)exact++;predictions.push({expected:e,actual:t,bbox:g.bbox});
 }
 return {ce,we,chars,ws,cer:ce/chars,wer:we/ws,recall,exact,predictions,unmatchedWords:words.length-used.size};
};
const worker=await createWorker('vie+eng',OEM.LSTM_ONLY,{langPath,cacheMethod:'none',gzip:true,legacyCore:false,legacyLang:false});
await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO,user_defined_dpi:'300',preserve_interword_spaces:'1'});
async function scan(source:typeof img|ReturnType<typeof createCanvas>,filter='none'){
 const c=createCanvas(w+pad*2,h+pad*2),ctx=c.getContext('2d');
 ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.filter=filter;
 ctx.drawImage(source,pad,pad,w,h);
 const start=performance.now(),result=await worker.recognize(c.toBuffer('image/png'),{},{text:true,blocks:true});
 return {lines:extractTesseractLines(result.data.blocks??[],w,h,pad),ms:Math.round(performance.now()-start)};
}
// All v23 fixtures are smaller than the old qualitySource threshold; v22
// used the primary pass alone. The two adaptive passes follow the v23 gate.
const base=await scan(img,name==='dark'?'grayscale(100%) invert(100%) contrast(165%) brightness(106%)':'grayscale(100%) contrast(130%)');
const passes:LiveTextLine[][]=[],times:number[]=[];
const local=normalizeAdaptiveOcrPixels(rgba,img.width,img.height,name==='dark',ADAPTIVE_OCR_VARIANTS[0]);
const bands=adaptiveTextBands(local,img.width,img.height,base.lines),weak=base.lines.some(l=>(l.confidence??100)<75);
if((bands.length>=2||bands.length===1&&base.lines.length===0)&&(bands.some(b=>b.uncovered)||weak)){
 for(const [i,v] of ADAPTIVE_OCR_VARIANTS.entries()){
  const source=createCanvas(img.width,img.height),ctx=source.getContext('2d'),data=ctx.createImageData(img.width,img.height);
  data.data.set(i===0?local:normalizeAdaptiveOcrPixels(rgba,img.width,img.height,name==='dark',v));ctx.putImageData(data,0,0);
  const recovered=await scan(source);passes.push(recovered.lines);times.push(recovered.ms);
 }
}
const merged=passes.length===2?mergeAdaptiveConsensus(base.lines,passes[0],passes[1]):base.lines;
const before=metrics(base.lines),after=metrics(merged);
const out={fixture:name,primaryMs:base.ms,adaptiveMs:times,bandsBefore:bands.filter(b=>b.uncovered).length,
 bandsAfter:adaptiveTextBands(local,img.width,img.height,merged).filter(b=>b.uncovered).length,
 conflictingWords:passes.length===2?countAdaptiveConflicts(base.lines,passes[0],passes[1]):0,
 uncertainWords:merged.flatMap(l=>l.words).filter(w=>(w.confidence??100)<75).length,
 before,after,priorExactRegressions:before.predictions.filter((p,i)=>p.expected===p.actual&&after.predictions[i].actual!==p.expected)};
console.log(JSON.stringify(out,null,2));
if(process.env.OCR_BENCH_OUTPUT)fs.writeFileSync(process.env.OCR_BENCH_OUTPUT,JSON.stringify(out,null,2)+'\n');
await worker.terminate();
