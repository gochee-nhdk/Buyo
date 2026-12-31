import { applyMildCameraSharpen } from './cameraCapture';
import { applyBoothFilm, type BoothFilmId } from './photoBoothDesign';

const luma = (data: Uint8ClampedArray, index: number) => (77 * data[index] + 150 * data[index + 1] + 29 * data[index + 2]) / 256;
const skin = (data: Uint8ClampedArray, i: number) => {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  // A limited warm-tone heuristic, not face recognition. Reject saturated,
  // very bright, shadow and neutral pixels; preserve hair/text/high contrast.
  return data[i + 3] === 255 && r > 65 && r < 249 && g > 42 && b > 26 &&
    r > g + 6 && g > b + 2 && r - b < 90 && r - g < 55;
};

/** Booth-only: gently attenuate small luminance variations in smooth warm
 * tones in the central portrait region. Never alter chroma or invent detail.
 * The strict edge and neighborhood checks leave text and background alone
 * unless they happen to meet the same warm-tone heuristic. */
export function polishPortrait(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 5 || height < 5 || data.length !== width * height * 4 || width * height > 4_200_000) return false;
  const original = data.slice();
  let changed = false;
  const stride = width * 4;
  const offsets = [-4, 4, -stride, stride];
  for (let y = Math.max(1, Math.ceil(height * 0.20)); y < Math.min(height - 1, height * 0.80); y++) {
    for (let x = Math.max(1, Math.ceil(width * 0.18)); x < Math.min(width - 1, width * 0.82); x++) {
      const dx = (x / width - 0.5) / 0.32, dy = (y / height - 0.5) / 0.30;
      if (dx * dx + dy * dy > 1) continue;
      const i = (y * width + x) * 4;
      if (!skin(original, i)) continue;
      const middle = luma(original, i);
      let total = 0, smooth = true;
      for (const offset of offsets) {
        const j = i + offset;
        const neighbor = luma(original, j);
        if (!skin(original, j) || Math.abs(neighbor - middle) > 16 ||
          Math.abs(original[j] - original[i]) > 20 || Math.abs(original[j + 1] - original[i + 1]) > 20 || Math.abs(original[j + 2] - original[i + 2]) > 20) {
          smooth = false; break;
        }
        total += neighbor;
      }
      if (!smooth) continue;
      const delta = Math.max(-4, Math.min(4, Math.round((total / 4 - middle) * 0.35)));
      if (delta === 0) continue;
      for (let c = 0; c < 3; c++) data[i + c] = original[i + c] + delta;
      changed = true;
    }
  }
  return changed;
}


/**
 * Small-neighborhood, range-gated noise reduction inspired by edge-preserving
 * bilateral smoothing, not a generative restoration model. Four nearby samples
 * must all resemble the original pixel; strong edges, saturated colors and
 * highlights are excluded. Shadows get slightly more luminance/chroma cleanup.
 */
export function denoiseBoothPixels(data:Uint8ClampedArray,width:number,height:number):boolean{
  if(width<3||height<3||width*height>4_200_000||data.length!==width*height*4)return false;
  const src=data.slice(),stride=width*4,neighbors=[-4,4,-stride,stride];
  let changed=false;
  for(let y=1;y<height-1;y++){
    for(let x=1;x<width-1;x++){
      const i=(y*width+x)*4;
      if(src[i+3]!==255)continue;
      const center=luma(src,i);
      if(center<12||center>244)continue;
      const shadow=Math.max(0,Math.min(1,(150-center)/130));
      const threshold=11+shadow*9;
      let red=0,green=0,blue=0,lum=0,low=255,high=0,ok=true;
      for(const offset of neighbors){
        const j=i+offset,neighbor=luma(src,j);
        if(src[j+3]!==255||Math.abs(neighbor-center)>threshold||
          Math.abs(src[j]-src[i])>threshold+5||Math.abs(src[j+1]-src[i+1])>threshold+5||Math.abs(src[j+2]-src[i+2])>threshold+5){ok=false;break;}
        low=Math.min(low,neighbor);high=Math.max(high,neighbor);
        red+=src[j];green+=src[j+1];blue+=src[j+2];lum+=neighbor;
      }
      if(!ok||high-low>threshold)continue;
      const local=lum/4-center;
      const lumaDelta=Math.max(-5,Math.min(5,local*(.25+.22*shadow)));
      const chromaStrength=.13+.14*shadow;
      const channel=(mean:number,c:number)=>{
        const residual=mean/4-src[i+c]-local;
        return Math.round(lumaDelta+Math.max(-2,Math.min(2,residual*chromaStrength)));
      };
      const r=channel(red,0),g=channel(green,1),b=channel(blue,2);
      if(r||g||b){data[i]=src[i]+r;data[i+1]=src[i+1]+g;data[i+2]=src[i+2]+b;changed=true;}
    }
  }
  return changed;
}

/**
 * Conservative scene-aware exposure and neutral balance, using sampled
 * luminance percentiles (not face inference). Only genuinely dark frames get
 * a small midtone lift. White balance requires abundant, varied near-neutral
 * samples; intentional colors/skin tones are protected. No fabricated detail.
 */
export function balanceBoothPixels(data:Uint8ClampedArray,width:number,height:number):boolean{
  if(width<8||height<8||width*height>4_200_000||data.length!==width*height*4)return false;
  const step=Math.max(1,Math.floor(Math.sqrt(width*height/4096)));
  const histogram=new Uint32Array(256);
  let count=0,neutral=0,low=255,high=0,rs=0,gs=0,bs=0;
  // Sampling is bounded and spatial, retaining evidence from the entire tile.
  for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
    const i=(y*width+x)*4;
    if(data[i+3]!==255)continue;
    const L=Math.round(luma(data,i)),r=data[i],g=data[i+1],b=data[i+2];
    histogram[L]++;count++;
    if(L>=42&&L<=215&&Math.max(r,g,b)-Math.min(r,g,b)<=18){
      neutral++;low=Math.min(low,L);high=Math.max(high,L);rs+=r;gs+=g;bs+=b;
    }
  }
  if(count<32)return false;
  function quantile(fraction:number){
    let cumulative=0;
    for(let i=0;i<256;i++){cumulative+=histogram[i];if(cumulative>=count*fraction)return i;}
    return 255;
  }
  const mid=quantile(.5),upper=quantile(.9);
  const lift=mid<72&&upper<125?Math.min(11,(72-mid)*.4,(125-upper)*.25):0;
  let dr=0,dg=0,db=0;
  if(neutral>=32&&neutral/count>=.40&&high-low>=36){
    const neutralL=(77*rs+150*gs+29*bs)/(256*neutral);
    const offset=(sum:number)=>Math.max(-3,Math.min(3,(neutralL-sum/neutral)*.35));
    dr=offset(rs);dg=offset(gs);db=offset(bs);
  }
  if(lift<1&&Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))<.65)return false;
  let changed=false;
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]!==255)continue;
    const r=data[i],g=data[i+1],b=data[i+2], L=luma(data,i);
    const maximum=Math.max(r,g,b), minimum=Math.min(r,g,b);
    // Avoid raising black level or clipping highlights, preserve RGB ratios.
    const delta=lift*Math.min(1,L/48)*Math.max(0,1-L/180);
    const gain=L>0?Math.min(1.14,1+delta/L,maximum?255/maximum:1):1;
    const wb=Math.max(0,1-(maximum-minimum)/32)*Math.min(1,L/45,(255-L)/45);
    const rr=Math.round(r*gain+dr*wb),gg=Math.round(g*gain+dg*wb),bb=Math.round(b*gain+db*wb);
    if(rr!==r||gg!==g||bb!==b){data[i]=rr;data[i+1]=gg;data[i+2]=bb;changed=true;}
  }
  return changed;
}

export interface BoothPixelOptions { width:number; height:number; portrait:boolean; sharpen:boolean; film:BoothFilmId; }
export function processBoothPixels(data: Uint8ClampedArray, options:BoothPixelOptions) {
  const denoised=denoiseBoothPixels(data,options.width,options.height);
  const balanced=balanceBoothPixels(data,options.width,options.height);
  const polished=options.portrait&&polishPortrait(data,options.width,options.height);
  const sharpened=options.sharpen&&applyMildCameraSharpen(data,options.width,options.height);
  if(options.film!=='natural')applyBoothFilm(data,options.film);
  return {changed:denoised||balanced||polished||sharpened||options.film!=='natural',sharpened,denoised};
}
