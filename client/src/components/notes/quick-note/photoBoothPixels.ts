import { applyBoothFilm, type BoothFilmId } from './photoBoothDesign';

const MAX_PIXELS = 4_200_000;
const clamp = (value:number,low:number,high:number)=>Math.min(high,Math.max(low,value));
const valid = (data:Uint8ClampedArray,width:number,height:number,min=3)=>
  Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>=min&&height>=min&&
  width*height<=MAX_PIXELS&&data.length===width*height*4;
const luma = (data: Uint8ClampedArray, index: number) => (77 * data[index] + 150 * data[index + 1] + 29 * data[index + 2]) / 256;
const warmTone = (data: Uint8ClampedArray, i: number) => {
  const r=data[i],g=data[i+1],b=data[i+2];
  // Broad but bounded warm-tone range; works with multiple complexion depths.
  // Not face detection. Neutral, strongly saturated and extreme tones are excluded.
  return data[i+3]===255&&r>48&&r<248&&g>30&&b>18&&r>g+4&&g>b+1&&
    r-b<Math.min(100,12+r*.48)&&r-g<Math.min(54,r*.34);
};

type NoiseEstimate={luma:number;chroma:number};
/** Bounded robust estimate of isolated high-frequency luma/chroma residuals.
 * Opposite samples must agree before contributing; text and steep gradients
 * cannot alone drive the strength up. This is not a sensor-noise measurement. */
function estimateNoise(data:Uint8ClampedArray,width:number,height:number):NoiseEstimate{
  if(!valid(data,width,height))return {luma:0,chroma:0};
  const hist=new Uint32Array(33),chromaHist=new Uint32Array(33);
  const step=Math.max(1,Math.floor(Math.sqrt(width*height/2800)));
  const stride=width*4;
  let count=0;
  for(let y=1;y<height-1;y+=step)for(let x=1;x<width-1;x+=step){
    const i=(y*width+x)*4,a=i-4,b=i+4,c=i-stride,d=i+stride;
    if(data[i+3]!==255||data[a+3]!==255||data[b+3]!==255||data[c+3]!==255||data[d+3]!==255)continue;
    const left=luma(data,a),right=luma(data,b),up=luma(data,c),down=luma(data,d),L=luma(data,i);
    if(L<12||L>220||Math.max(left,right,up,down)-Math.min(left,right,up,down)>30)continue;
    const mean=(left+right+up+down)/4, residual=L-mean;
    if(Math.abs(residual)>32)continue;
    let colorResidual=0;
    for(let ch=0;ch<3;ch++){
      const channel=data[i+ch]-(data[a+ch]+data[b+ch]+data[c+ch]+data[d+ch])/4;
      colorResidual=Math.max(colorResidual,Math.abs(channel-residual));
    }
    hist[Math.round(Math.abs(residual))]++;
    chromaHist[Math.min(32,Math.round(colorResidual))]++;
    count++;
  }
  if(count<24)return {luma:0,chroma:0};
  const median=(h:Uint32Array)=>{let sum=0;for(let i=0;i<h.length;i++){sum+=h[i];if(sum>=count*.5)return i;}return 0;};
  return {luma:Math.min(12,median(hist)),chroma:Math.min(14,median(chromaHist))};
}

/** Local warm-tone polish for portraits (including group shots).
 * Never changes skin hue or shape, and never paints a fictitious detail.
 * An inset region plus eight agreeing samples rejects text, eyes/hair edges,
 * sharp features and isolated warm objects. Small luma-only change (±4). */
export function polishPortrait(data:Uint8ClampedArray,width:number,height:number):boolean{
  if(!valid(data,width,height,5))return false;
  const src=data.slice(),stride=width*4;
  const offsets=[-4,4,-stride,stride,-stride-4,-stride+4,stride-4,stride+4];
  const xStart=Math.max(1,Math.ceil(width*.09)),xEnd=Math.min(width-1,Math.floor(width*.91));
  const yStart=Math.max(1,Math.ceil(height*.12)),yEnd=Math.min(height-1,Math.floor(height*.88));
  let changed=false;
  for(let y=yStart;y<yEnd;y++)for(let x=xStart;x<xEnd;x++){
    const i=(y*width+x)*4;
    if(!warmTone(src,i))continue;
    const middle=luma(src,i);
    let total=0,sumWeight=0,low=255,high=0,smooth=true;
    for(let n=0;n<8;n++){
      const j=i+offsets[n],neighbor=luma(src,j),diff=Math.abs(neighbor-middle);
      if(!warmTone(src,j)||diff>19||Math.abs(src[j]-src[i])>21||
        Math.abs(src[j+1]-src[i+1])>21||Math.abs(src[j+2]-src[i+2])>21){smooth=false;break;}
      const w=(n<4?1:.65)*(1-diff/22);
      total+=neighbor*w;sumWeight+=w;
      low=Math.min(low,neighbor);high=Math.max(high,neighbor);
    }
    if(!smooth||high-low>20||sumWeight===0)continue;
    // Retain fine texture. Never brighten skin preferentially.
    const delta=clamp(Math.round((total/sumWeight-middle)*.35),-4,4);
    if(delta===0)continue;
    for(let c=0;c<3;c++)data[i+c]=src[i+c]+delta;
    changed=true;
  }
  return changed;
}

/** Adaptive small-neighborhood denoising. A robust noise estimate allows
 * more chroma cleanup in genuinely noisy shadows, but does not license
 * crossing steep edges. Bright/highly saturated regions keep more texture.
 * All deltas are bounded, transparent samples are left byte-identical. */
export function denoiseBoothPixels(data:Uint8ClampedArray,width:number,height:number,noise?:NoiseEstimate):boolean{
  if(!valid(data,width,height))return false;
  const estimate=noise??estimateNoise(data,width,height);
  const src=data.slice(),stride=width*4,neighbors=[-4,4,-stride,stride];
  let changed=false;
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const i=(y*width+x)*4;
    if(src[i+3]!==255)continue;
    const r0=src[i],g0=src[i+1],b0=src[i+2],center=luma(src,i);
    if(center<12||center>244)continue;
    const shadow=clamp((150-center)/130,0,1);
    const saturation=Math.max(r0,g0,b0)-Math.min(r0,g0,b0);
    // Strong textures and saturated objects should not be smudged.
    const colorWeight=clamp(1-saturation/150,.35,1);
    const threshold=11+shadow*9+estimate.luma*(.25+shadow*.65);
    const chromaThreshold=threshold+5+estimate.chroma*shadow*.8;
    let red=0,green=0,blue=0,lum=0,low=255,high=0,ok=true;
    for(const offset of neighbors){
      const j=i+offset,neighbor=luma(src,j);
      if(src[j+3]!==255||Math.abs(neighbor-center)>threshold||
        Math.abs(src[j]-r0)>chromaThreshold||Math.abs(src[j+1]-g0)>chromaThreshold||
        Math.abs(src[j+2]-b0)>chromaThreshold){ok=false;break;}
      low=Math.min(low,neighbor);high=Math.max(high,neighbor);
      red+=src[j];green+=src[j+1];blue+=src[j+2];lum+=neighbor;
    }
    if(!ok||high-low>threshold*1.12)continue;
    const local=lum/4-center;
    const lumStrength=(.24+.23*shadow+.08*shadow*(estimate.luma/12))*colorWeight;
    const lumaDelta=clamp(local*lumStrength,-7,7);
    const chromaStrength=(.13+.19*shadow+.12*shadow*(estimate.chroma/14))*colorWeight;
    // Color noise tends to be more visible than small luma variations.
    const chromaLimit=2+shadow*2;
    const r=Math.round(lumaDelta+clamp((red/4-r0-local)*chromaStrength,-chromaLimit,chromaLimit));
    const g=Math.round(lumaDelta+clamp((green/4-g0-local)*chromaStrength,-chromaLimit,chromaLimit));
    const b=Math.round(lumaDelta+clamp((blue/4-b0-local)*chromaStrength,-chromaLimit,chromaLimit));
    if(r||g||b){data[i]=r0+r;data[i+1]=g0+g;data[i+2]=b0+b;changed=true;}
  }
  return changed;
}

/** Scene-aware monotonic luminance tone curve and evidence-gated white balance.
 * A percentile in the lower two thirds decides exposure, instead of requiring
 * the brightest tenth to be dark, important for cafés with lights in frame.
 * Highlight/black anchors and bounded RGB gain preserve detail and color.
 * White balance requires neutral-like samples across varied luminance and
 * spatial regions; cannot recover clipped/missing colors or know artistic intent. */
export function balanceBoothPixels(data:Uint8ClampedArray,width:number,height:number):boolean{
  if(!valid(data,width,height,8))return false;
  const step=Math.max(1,Math.floor(Math.sqrt(width*height/4096)));
  const histogram=new Uint32Array(256),bandCounts=new Uint32Array(3);
  const rBands=new Float64Array(3),gBands=new Float64Array(3),bBands=new Float64Array(3);
  let count=0,neutral=0,low=255,high=0,rs=0,gs=0,bs=0,regions=0;
  for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
    const i=(y*width+x)*4;
    if(data[i+3]!==255)continue;
    const L=Math.round(luma(data,i)),r=data[i],g=data[i+1],b=data[i+2];
    histogram[L]++;count++;
    if(L>=40&&L<=225&&Math.max(r,g,b)-Math.min(r,g,b)<=Math.min(36,12+L*.18)){
      neutral++;low=Math.min(low,L);high=Math.max(high,L);rs+=r;gs+=g;bs+=b;
      const band=L<95?0:L<165?1:2;bandCounts[band]++;rBands[band]+=r-L;gBands[band]+=g-L;bBands[band]+=b-L;
      regions|=1<<((x>=width/2?1:0)+(y>=height/2?2:0));
    }
  }
  if(count<32)return false;
  function quantile(fraction:number){let cumulative=0;for(let i=0;i<256;i++){cumulative+=histogram[i];if(cumulative>=count*fraction)return i;}return 255;}
  const lower=quantile(.25),mid=quantile(.5),upperMid=quantile(.65);
  const lift=mid<91&&upperMid<138?Math.min(13,(91-mid)*.4,(138-upperMid)*.32):0;
  const soften=mid>185&&lower>145?Math.min(7,(mid-185)*.22,(lower-145)*.18):0;
  let dr=0,dg=0,db=0;
  let coveredRegions=0;for(let i=0;i<4;i++)coveredRegions+=(regions>>i)&1;
  const sufficientBands=[0,1,2].filter(b=>bandCounts[b]>=Math.max(8,neutral*.10));
  if(neutral>=32&&neutral/count>=.32&&high-low>=36&&coveredRegions>=3&&sufficientBands.length>=2){
    const consistency=(sums:Float64Array)=>{
      const means=sufficientBands.map(b=>sums[b]/bandCounts[b]);
      return Math.max(...means)-Math.min(...means)<=9;
    };
    if(consistency(rBands)&&consistency(gBands)&&consistency(bBands)){
      const neutralL=(77*rs+150*gs+29*bs)/(256*neutral);
      const offset=(sum:number)=>clamp((neutralL-sum/neutral)*.48,-6,6);
      dr=offset(rs);dg=offset(gs);db=offset(bs);
    }
  }
  if(lift<.75&&soften<.75&&Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))<.65)return false;
  // Lookup avoids evaluating the tone curve from scratch per pixel.
  const safe=(value:number,original:number)=>clamp(Math.round(value),original>0?1:0,original<255?254:255);
  const tone=new Float32Array(256);
  for(let L=0;L<256;L++){
    // Anchor pure blacks, taper midtone lift before the highlight shoulder.
    const shadowLift=lift*Math.min(1,L/48)*Math.max(0,1-L/185);
    const brightCompression=soften*Math.min(1,L/145)*Math.max(0,(245-L)/100);
    tone[L]=shadowLift-brightCompression;
  }
  let changed=false;
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]!==255)continue;
    const r=data[i],g=data[i+1],b=data[i+2],L=luma(data,i);
    const maximum=Math.max(r,g,b),minimum=Math.min(r,g,b);
    // Protect highlight headroom and avoid lifting black into gray.
    const delta=tone[Math.round(L)];
    const gain=L>0?clamp(1+delta/L,.93,Math.min(1.16,maximum?(maximum<255?254:255)/maximum:1)):1;
    const chroma=maximum-minimum;
    const neutralWeight=Math.max(0,1-chroma/52);
    const wb=neutralWeight*neutralWeight*Math.min(1,L/45,(255-L)/45);
    // A previously non-clipped channel must not newly hit black or white.
    const rr=safe(r*gain+dr*wb,r),gg=safe(g*gain+dg*wb,g),bb=safe(b*gain+db*wb,b);
    if(rr!==r||gg!==g||bb!==b){data[i]=rr;data[i+1]=gg;data[i+2]=bb;changed=true;}
  }
  return changed;
}

/** Texture-limited luminance sharpening. Suppress low-amplitude noise,
 * avoid accentuating clipped lights/black outlines, and keep channel headroom.
 * The density of strong edges never increases the threshold on soft details. */
export function sharpenBoothPixels(data:Uint8ClampedArray,width:number,height:number,noise?:NoiseEstimate):boolean{
  if(!valid(data,width,height))return false;
  const estimate=noise??estimateNoise(data,width,height);
  const src=data.slice(),stride=width*4,offsets=[-4,4,-stride,stride];
  let changed=false;
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const i=(y*width+x)*4;
    if(src[i+3]!==255)continue;
    const center=luma(src,i);
    if(center<18||center>237)continue;
    const shadow=clamp((155-center)/135,0,1);
    let sum=0,min=center,max=center,ok=true;
    for(const offset of offsets){
      const j=i+offset;
      if(src[j+3]!==255){ok=false;break;}
      const neighbor=luma(src,j);sum+=neighbor;min=Math.min(min,neighbor);max=Math.max(max,neighbor);
    }
    if(!ok||max-min>68||max-min<5)continue;
    const detail=center-sum/4;
    const threshold=3.5+shadow*(2+estimate.luma*.40);
    if(Math.abs(detail)<=threshold)continue;
    // Smoothly attenuate very strong edges instead of introducing halos.
    const edgeWeight=clamp((68-(max-min))/38,0,1);
    const delta=Math.round(Math.sign(detail)*(Math.abs(detail)-threshold)*.38*edgeWeight*(1-.45*shadow));
    if(!delta)continue;
    const minChannel=Math.min(src[i],src[i+1],src[i+2]),maxChannel=Math.max(src[i],src[i+1],src[i+2]);
    const bounded=clamp(delta,-Math.min(6,minChannel),Math.min(6,255-maxChannel));
    if(!bounded)continue;
    for(let c=0;c<3;c++)data[i+c]=src[i+c]+bounded;
    changed=true;
  }
  return changed;
}

export interface BoothPixelOptions { width:number; height:number; portrait:boolean; sharpen:boolean; film:BoothFilmId; }
export function processBoothPixels(data:Uint8ClampedArray,options:BoothPixelOptions){
  const {width,height}=options;
  // Derive exposure and noise from neutral data; effects are applied last so
  // changing film cannot re-denoise or re-balance an artistically graded image.
  const noise=estimateNoise(data,width,height);
  const denoised=denoiseBoothPixels(data,width,height,noise);
  const balanced=balanceBoothPixels(data,width,height);
  const polished=options.portrait&&polishPortrait(data,width,height);
  const sharpened=options.sharpen&&sharpenBoothPixels(data,width,height,noise);
  if(options.film!=='natural')applyBoothFilm(data,options.film);
  return {changed:denoised||balanced||polished||sharpened||options.film!=='natural',sharpened,denoised};
}
