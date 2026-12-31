import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { extractTesseractLines, type LiveTextLine } from '../src/services/liveTextService';
import { buildFaintUiTilePixels, selectFaintUiTiles, mapFaintTileBlocks, mergeFaintUiLines, selectShortWordRegions, mergeAgreedShortWord, SHORT_WORD_CROP_VARIANTS, SHORT_WORD_CROP_PAD } from '../src/services/localOcrEnhancement';
import { extractSmartChipsFromText } from '../src/services/smartChips';
const name=process.argv[2]??'dense';
const fixture=fileURLToPath(new URL(name==='minimal-pairs'?'../../docs/qa/ocr-v22/':'../../docs/qa/ocr-v21/',import.meta.url));
if (!['dense','paragraph','simple','minimal-pairs'].includes(name)) throw new Error('Choose dense, paragraph, simple or minimal-pairs');
const langPath=process.env.OCR_BENCH_LANG_PATH;
if (!langPath || !fs.existsSync(path.join(langPath,'vie.traineddata.gz')) || !fs.existsSync(path.join(langPath,'eng.traineddata.gz'))) {
  throw new Error('Set OCR_BENCH_LANG_PATH to existing local vie+eng gzip assets; this benchmark does not download language packs.');
}
const img=await loadImage(path.join(fixture,name+'.png'));
const gt=JSON.parse(fs.readFileSync(path.join(fixture,name+'-gt.json'),'utf8')) as {text:string,bbox:number[]}[];
const normWidth=Math.min(2200,img.width),normHeight=Math.round(img.height*normWidth/img.width),pad=16;
const src=createCanvas(img.width,img.height);
const srcCtx=src.getContext('2d');srcCtx.drawImage(img,0,0);
const data=srcCtx.getImageData(0,0,src.width,src.height).data;
const c=createCanvas(normWidth+2*pad,normHeight+2*pad),ctx=c.getContext('2d');
ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.imageSmoothingQuality='high';ctx.filter='grayscale(100%) contrast(130%)';ctx.drawImage(img,pad,pad,normWidth,normHeight);
let t=performance.now();
const worker=await createWorker('vie+eng',OEM.LSTM_ONLY,{langPath,cacheMethod:'none',gzip:true,legacyCore:false,legacyLang:false});
await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO,user_defined_dpi:'300',preserve_interword_spaces:'1'});
console.log('worker init cached local assets ms',Math.round(performance.now()-t));
const recognize=async (canvas:ReturnType<typeof createCanvas>)=>worker.recognize(canvas.toBuffer('image/png'),{},{text:true,blocks:true});
t=performance.now();
const base=extractTesseractLines((await recognize(c)).data.blocks??[],normWidth,normHeight,pad);
const primaryMs=Math.round(performance.now()-t);
console.log('primary',primaryMs,base.length); console.log('base price', JSON.stringify(base.filter(l=>/7\.500/.test(l.text))));
const tiles=selectFaintUiTiles(data,src.width,src.height,base);
console.log('tiles',tiles);
const edit=(a:string[],b:string[])=>{
 let prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row.push(Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1])));prev=row;}
 return prev[b.length];
};
const metrics=(lines:LiveTextLine[])=>{
 const words=lines.flatMap(l=>l.words).map(w=>({text:w.text,x:(w.bbox.x0+w.bbox.x1)/2*img.width,y:(w.bbox.y0+w.bbox.y1)/2*img.height,bbox:w.bbox}));
 const used=new Set<number>();let charErrors=0,chars=0,wordErrors=0,totalWords=0,exact=0,recall=0;const failures=[],predictions=[];
 const clean=(s:string)=>s.normalize('NFC').replace(/\s+/g,' ').trim();
 for(const region of gt){
 const [x0,y0,x1,y1]=region.bbox;
 const hits=words.map((w,i)=>({w,i})).filter(({w})=>w.x>=x0-5&&w.x<=x1+5&&w.y>=y0-5&&w.y<=y1+5).sort((a,b)=>a.w.x-b.w.x);
 hits.forEach(({i})=>used.add(i));
 const actual=clean(hits.map(({w})=>w.text).join(' ')),expected=clean(region.text);
 const a=[...expected],b=[...actual],aw=expected.split(' '),bw=actual?actual.split(' '):[];
 charErrors+=edit(a,b);chars+=a.length;wordErrors+=edit(aw,bw);totalWords+=aw.length;
 predictions.push({expected,actual,bbox:region.bbox}); if(actual===expected)exact++;else failures.push({expected,actual});
 if(actual)recall++;
 }
 return {regions:gt.length,exact,recall,cer:charErrors/chars,wer:wordErrors/totalWords,charErrors,chars,wordErrors,totalWords,unmatchedWords:words.length-used.size,wordCount:words.length,failures,predictions};
};
console.log('base',JSON.stringify(metrics(base)));
await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
let final=base;const tileTimes=[];
t=performance.now();
for(const tile of tiles){
 const start=performance.now();const raw=createCanvas(tile.x1-tile.x0,tile.y1-tile.y0),rc=raw.getContext('2d');
 const pix=rc.createImageData(raw.width,raw.height);pix.data.set(buildFaintUiTilePixels(data,src.width,tile));rc.putImageData(pix,0,0);
 const scale=Math.min(2,Math.sqrt(3_200_000/(raw.width*raw.height)));
 const sw=Math.round(raw.width*scale),sh=Math.round(raw.height*scale),p=16;
 const scaled=createCanvas(sw+p*2,sh+p*2),sc=scaled.getContext('2d');sc.fillStyle='white';sc.fillRect(0,0,scaled.width,scaled.height);sc.imageSmoothingQuality='high';sc.drawImage(raw,p,p,sw,sh);
 const blocks=(await recognize(scaled)).data.blocks??[];
 const mapped=mapFaintTileBlocks(blocks,{tile,sourceWidth:img.width,sourceHeight:img.height,scaledWidth:sw,scaledHeight:sh,pad:p},normWidth,normHeight,pad);
 const recovered=extractTesseractLines(mapped,normWidth,normHeight,pad); console.log('candidate price', JSON.stringify(recovered.filter(l=>/7\.500/.test(l.text))));
 final=mergeFaintUiLines(final,recovered);
 tileTimes.push(Math.round(performance.now()-start));console.log('tile',tileTimes.at(-1),recovered.length,final.length);
 if(performance.now()-t>=15000)break;
}
const before=metrics(final);
const shortRegions=process.env.OCR_BENCH_DISABLE_SHORT_WORDS==='1'?[]:selectShortWordRegions(final,src.width,src.height), repairs=[];
const wordStartedAt=performance.now();
if (shortRegions.length) await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE});
for(const region of shortRegions){
 if (performance.now()-wordStartedAt>=2800) break;
 const tile={...region,background:255,score:0};
 const original=final[region.lineIndex];
 const scans:LiveTextLine[][]=[];
 for(const {scale,filter} of SHORT_WORD_CROP_VARIANTS){
  if (performance.now()-wordStartedAt>=2800) break;
  const sw=Math.round((region.x1-region.x0)*scale),sh=Math.round((region.y1-region.y0)*scale),p=SHORT_WORD_CROP_PAD;
  const cropped=createCanvas(sw+2*p,sh+2*p),ct=cropped.getContext('2d');
  ct.fillStyle='white';ct.fillRect(0,0,cropped.width,cropped.height);ct.imageSmoothingQuality='high';ct.filter=filter;
  ct.drawImage(src,region.x0,region.y0,region.x1-region.x0,region.y1-region.y0,p,p,sw,sh);
  const blocks=(await recognize(cropped)).data.blocks??[];
  const mapped=mapFaintTileBlocks(blocks,{tile,sourceWidth:img.width,sourceHeight:img.height,scaledWidth:sw,scaledHeight:sh,pad:p},normWidth,normHeight,pad);
  scans.push(extractTesseractLines(mapped,normWidth,normHeight,pad));
 }
 const updated=scans.length===2&&scans[0].length===1&&scans[1].length===1?mergeAgreedShortWord(original,scans[0][0],scans[1][0]):original;
 if(updated!==original)final[region.lineIndex]=updated;
 repairs.push({original:original.text,raw:scans[0]?.map(l=>l.text),contrast:scans[1]?.map(l=>l.text),updated:updated.text,region});
}
const wordMs=Math.round(performance.now()-wordStartedAt);
const after=metrics(final);
const newWrong=before.predictions.filter((prior,i)=>prior.actual===prior.expected&&after.predictions[i].actual!==prior.expected);
const result={primaryMs,tileTimes,shortRegions:shortRegions.length,wordMs,repairs,newWrong,base:metrics(base),before,final:after,chips:extractSmartChipsFromText(final.map(l=>l.text).join('\n'),{unverifiedOcr:true})};
console.log('final',JSON.stringify(result));
if (process.env.OCR_BENCH_OUTPUT) fs.writeFileSync(process.env.OCR_BENCH_OUTPUT,JSON.stringify(result,null,2));
await worker.terminate();
