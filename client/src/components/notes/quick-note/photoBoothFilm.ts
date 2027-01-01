/** Original film-inspired looks, not manufacturer LUTs or calibrated film response.
 * Live CSS approximates the basic matrix; actual review, swatches and export use the same
 * scene-independent RGB grading algorithm with tonal/chroma controls.
 * No external assets or photo uploads. */
export type BoothFilmFamily = 'neutral' | 'portrait' | 'negative' | 'slide' | 'cinema' | 'mono' | 'creative';
interface FilmSettings { brightness: number; contrast: number; saturation: number; sepia: number; hue: number; family: BoothFilmFamily; }
export const BOOTH_FILM_FAMILIES = [
  {id:'all',label:'Tất cả'}, {id:'portrait',label:'Chân dung'}, {id:'negative',label:'Âm bản'},
  {id:'slide',label:'Dương bản'}, {id:'cinema',label:'Điện ảnh'}, {id:'mono',label:'Đen trắng'}, {id:'creative',label:'Sáng tạo'},
] as const;
export const BOOTH_FILMS = [
  { id:'natural', label:'Tự nhiên', brightness:1, contrast:1, saturation:1, sepia:0, hue:0, family:'neutral', swatch:'#c7a38c' },
  { id:'golden', label:'Golden', brightness:1.035, contrast:1.06, saturation:1.08, sepia:.14, hue:-3, family:'negative', swatch:'#d9a067' },
  { id:'soft', label:'Soft Portrait', brightness:1.035, contrast:.92, saturation:.96, sepia:.020, hue:0, family:'portrait', swatch:'#ecd0bc' },
  { id:'instant', label:'Instant', brightness:1.025, contrast:.87, saturation:1.08, sepia:.10, hue:3, family:'creative', swatch:'#d9bc8d' },
  { id:'vintage', label:'Vintage 90', brightness:1.015, contrast:.91, saturation:.78, sepia:.20, hue:-5, family:'negative', swatch:'#bfa17b' },
  { id:'cinema', label:'Cinema', brightness:.99, contrast:1.16, saturation:.84, sepia:.045, hue:-4, family:'cinema', swatch:'#a78362' },
  { id:'cool', label:'Muted Film', brightness:1.01, contrast:1.10, saturation:.69, sepia:0, hue:2, family:'negative', swatch:'#8498b2' },
  { id:'vivid', label:'Vivid', brightness:1.00, contrast:1.13, saturation:1.30, sepia:0, hue:0, family:'slide', swatch:'#c95060' },
  { id:'mono', label:'B&W', brightness:1.02, contrast:1.12, saturation:0, sepia:0, hue:0, family:'mono', swatch:'#777777' },
  { id:'noir', label:'Noir', brightness:.94, contrast:1.25, saturation:0, sepia:.025, hue:0, family:'mono', swatch:'#333333' },
  { id:'sepia', label:'Màu nâu cổ', brightness:1.03, contrast:.94, saturation:.50, sepia:.70, hue:0, family:'creative', swatch:'#a17d52' },
  { id:'portrait400', label:'Portrait 400', brightness:1.015, contrast:.97, saturation:1.02, sepia:.02, hue:-1, family:'portrait', swatch:'#c99279' },
  { id:'rose', label:'Rose Portrait', brightness:1.045, contrast:.92, saturation:.94, sepia:.035, hue:-6, family:'portrait', swatch:'#dea5ab' },
  { id:'pearl', label:'Pearl', brightness:1.04, contrast:.88, saturation:.81, sepia:.015, hue:3, family:'portrait', swatch:'#d6c6c5' },
  { id:'sunlit200', label:'Sunlit 200', brightness:1.02, contrast:1.10, saturation:1.14, sepia:.10, hue:-3, family:'negative', swatch:'#d99944' },
  { id:'journal', label:'Journal', brightness:1.00, contrast:1.14, saturation:.79, sepia:.02, hue:4, family:'negative', swatch:'#7d8d8c' },
  { id:'everyday', label:'Everyday Neg', brightness:1.02, contrast:1.12, saturation:1.04, sepia:.02, hue:-2, family:'negative', swatch:'#b58e67' },
  { id:'amberarchive', label:'Amber Archive', brightness:1.00, contrast:1.08, saturation:.86, sepia:.24, hue:2, family:'negative', swatch:'#ac8158' },
  { id:'fadedprint', label:'Faded Print', brightness:1.025, contrast:.86, saturation:.82, sepia:.08, hue:5, family:'negative', swatch:'#bcb49d' },
  { id:'vivid100', label:'Vivid 100', brightness:1.0, contrast:1.13, saturation:1.30, sepia:0, hue:1, family:'slide', swatch:'#b5493c' },
  { id:'slide100', label:'Slide 100', brightness:1.0, contrast:1.08, saturation:1.14, sepia:0, hue:0, family:'slide', swatch:'#568f9b' },
  { id:'natureslide', label:'Nature Slide', brightness:.985, contrast:1.18, saturation:1.22, sepia:0, hue:2, family:'slide', swatch:'#54875f' },
  { id:'nighttungsten', label:'Night Tungsten', brightness:1.025, contrast:1.08, saturation:.86, sepia:0, hue:7, family:'cinema', swatch:'#728da9' },
  { id:'cinemasoft', label:'Cinema Soft', brightness:1.01, contrast:.91, saturation:.85, sepia:.02, hue:2, family:'cinema', swatch:'#899585' },
  { id:'silverbleach', label:'Silver Bleach', brightness:1.005, contrast:1.20, saturation:.58, sepia:.02, hue:7, family:'cinema', swatch:'#878b86' },
  { id:'streetmono', label:'Street Mono', brightness:1.0, contrast:1.15, saturation:0, sepia:0, hue:0, family:'mono', swatch:'#686868' },
  { id:'finemono', label:'Fine Mono', brightness:1.035, contrast:1.025, saturation:0, sepia:0, hue:0, family:'mono', swatch:'#a0a0a0' },
  { id:'coolsilver', label:'Cool Silver', brightness:1.035, contrast:1.08, saturation:0, sepia:.11, hue:165, family:'mono', swatch:'#86949e' },
  { id:'metrofade', label:'Metro Fade', brightness:1.035, contrast:1.08, saturation:.68, sepia:.03, hue:12, family:'creative', swatch:'#8c9783' },
  { id:'violetshift', label:'Violet Shift', brightness:1.015, contrast:1.03, saturation:.86, sepia:0, hue:35, family:'creative', swatch:'#aa7baa' },
  { id:'aquashift', label:'Aqua Shift', brightness:1.03, contrast:1.08, saturation:1.04, sepia:.015, hue:-28, family:'creative', swatch:'#5499a7' },
  { id:'honeyretro', label:'Honey Retro', brightness:1.025, contrast:1.05, saturation:1.03, sepia:.30, hue:-8, family:'creative', swatch:'#d79e53' },
  { id:'dreamprint', label:'Dream Print', brightness:1.04, contrast:.89, saturation:.91, sepia:.08, hue:-3, family:'creative', swatch:'#cfabaf' },
  { id:'ember', label:'Ember', brightness:.99, contrast:1.19, saturation:1.04, sepia:.16, hue:-12, family:'creative', swatch:'#c36548' },
] as const satisfies readonly (FilmSettings & {id: string;label:string;swatch:string})[];
export type BoothFilmId = typeof BOOTH_FILMS[number]['id'];
export type BoothFilm = typeof BOOTH_FILMS[number];
export const getBoothFilm = (id: BoothFilmId): BoothFilm => BOOTH_FILMS.find(item=>item.id===id)??BOOTH_FILMS[0];
export function boothFilmCss(film: BoothFilmId) {
  if (film==='natural') return 'none';
  const f=getBoothFilm(film);
  return `brightness(${f.brightness}) contrast(${f.contrast}) saturate(${f.saturation}) sepia(${f.sepia}) hue-rotate(${f.hue}deg)`;
}
/** Qualitative descriptions inspired by camera makers' published looks:
 * balanced Standard, smooth portrait, vivid landscape, subdued documentary,
 * soft cinema/flat, monochrome grading. These are not vendor LUTs or RAW profiles. */
const FILM_DESCRIPTIONS: Partial<Record<BoothFilmId,string>> = {
  natural:'Màu gốc, không áp màu phim',
  golden:'Ánh vàng ấm, bóng đổ trung tính',
  soft:'Da dịu, chuyển sáng tối mềm',
  portrait400:'Tông da tự nhiên, sáng không gắt',
  rose:'Sắc hồng nhẹ, dành cho chân dung',
  pearl:'Sáng trong, tương phản thấp',
  journal:'Màu tài liệu cổ điển, đỏ xanh dịu, bóng sâu',
  everyday:'Màu cân bằng, tương phản tự nhiên',
  vivid:'Lam và lục nổi bật, sáng giàu màu',
  vivid100:'Đậm màu, ưu tiên đỏ và vàng',
  slide100:'Màu trong, lam và xanh cân bằng',
  natureslide:'Lục sâu, lam trong, dành cho cảnh vật',
  cinema:'Bóng xanh lạnh, vùng sáng ấm',
  nighttungsten:'Bóng lạnh, vùng sáng dịu, hợp ánh đèn',
  cinemasoft:'Tông điện ảnh phẳng, chuyển sáng mềm',
  silverbleach:'Bạc, ít bão hòa và bóng sâu',
  mono:'Đen trắng cân bằng',
  noir:'Đen trắng tương phản mạnh',
  streetmono:'Đen trắng giàu chi tiết đô thị',
  finemono:'Đen trắng chuyển tông nhẹ',
  coolsilver:'Bạc ánh lam',
};
export const getBoothFilmDescription=(id:BoothFilmId)=>FILM_DESCRIPTIONS[id]??({
  neutral:'Màu tự nhiên',portrait:'Tông chân dung dịu',negative:'Âm bản hoài cổ',
  slide:'Màu trong, tương phản rõ',cinema:'Tông điện ảnh',mono:'Đen trắng',creative:'Màu sáng tạo',
} satisfies Record<BoothFilmFamily,string>)[getBoothFilm(id).family];

const clamp=(v:number)=>Math.max(0,Math.min(255,v));
type Tone = {toe:number;shoulder:number;shadow:[number,number,number];light:[number,number,number];skin:number;palette:[number,number,number];};
const neutralPalette:[number,number,number]=[1,1,1];
const familyTone:Record<BoothFilmFamily,Tone> = {
  neutral:{toe:0,shoulder:0,shadow:[0,0,0],light:[0,0,0],skin:0,palette:neutralPalette},
  portrait:{toe:5,shoulder:8,shadow:[0,1,2],light:[3,0,-2],skin:.32,palette:[.97,.91,.98]},
  negative:{toe:4,shoulder:4,shadow:[-1,1,3],light:[3,1,-3],skin:.19,palette:[1.03,.91,.98]},
  slide:{toe:-3,shoulder:2,shadow:[-3,0,3],light:[1,1,0],skin:.30,palette:[1.01,1.09,1.10]},
  cinema:{toe:2,shoulder:8,shadow:[-6,2,8],light:[5,1,-5],skin:.24,palette:[.97,.89,1.05]},
  mono:{toe:0,shoulder:2,shadow:[0,0,0],light:[0,0,0],skin:0,palette:neutralPalette},
  creative:{toe:2,shoulder:3,shadow:[0,0,0],light:[0,0,0],skin:0,palette:neutralPalette},
};
const customTones:Partial<Record<BoothFilmId,Partial<Tone>>> = {
  portrait400:{toe:5,shoulder:9,shadow:[0,0,1],light:[2,0,-1],skin:.40,palette:[1,.97,1]},
  rose:{shadow:[3,0,4],light:[5,-1,2],skin:.34,palette:[1.05,.86,1.01]},
  pearl:{toe:7,shoulder:10,shadow:[0,1,2],light:[1,1,0],skin:.35,palette:[.90,.92,1]},
  golden:{toe:3,shoulder:3,shadow:[0,0,-1],light:[7,2,-6],skin:.28,palette:[1.07,.97,.90]},
  sunlit200:{toe:4,shoulder:4,shadow:[2,0,-2],light:[8,3,-6],skin:.22,palette:[1.09,1.03,.91]},
  journal:{toe:-2,shoulder:4,shadow:[-5,1,6],light:[2,1,-2],skin:.26,palette:[.84,.86,1.10]},
  amberarchive:{toe:4,shoulder:6,shadow:[2,0,-2],light:[9,3,-7],skin:.18},
  vivid100:{palette:[1.12,1.01,1.01],shadow:[-2,0,1],light:[3,1,-1]},
  slide100:{toe:-1,shoulder:3,shadow:[-1,0,2],light:[1,1,0],skin:.30,palette:[.99,1.04,1.07]},
  natureslide:{palette:[.93,1.15,1.12],shadow:[-4,1,3],light:[0,1,1]},
  nighttungsten:{toe:1,shoulder:9,shadow:[-9,1,11],light:[-2,1,4],skin:.32,palette:[.92,.91,1.05]},
  cinemasoft:{toe:8,shoulder:9,shadow:[-3,2,5],light:[3,1,-3],skin:.30,palette:[.91,.90,.98]},
  silverbleach:{toe:-2,shoulder:6,shadow:[-4,0,5],light:[2,0,-3],skin:.18},
  metrofade:{toe:9,shoulder:3,shadow:[-4,3,3],light:[3,1,-2]},
  dreamprint:{toe:7,shoulder:9,shadow:[2,0,3],light:[6,0,-2],skin:.24},
  ember:{toe:-1,shoulder:5,shadow:[5,-2,-4],light:[6,2,-5]},
};
const toneFor=(film:BoothFilm):Tone=>({...familyTone[film.family],...customTones[film.id]});

interface FilmTransform{
  channel:Float32Array; rTone:Float32Array; gTone:Float32Array; bTone:Float32Array;
  chroma:Float32Array; hueMatrix:number[]; hueRotate:boolean; saturation:number; sepia:number;
  skin:number; palette:[number,number,number];
}
// A bounded, one-profile cache per realm/worker. Avoid recreating grading
// tables for six separate exposures; no full image or GPU texture is cached.
let cachedId:BoothFilmId|undefined,cached:FilmTransform|undefined;
function transformFor(id:BoothFilmId):FilmTransform{
  if(cachedId===id&&cached)return cached;
  const film=getBoothFilm(id),tone=toneFor(film),{brightness,contrast,saturation,sepia,hue}=film;
  const angle=hue*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const hueMatrix=[
    .213+.787*c-.213*s,.715-.715*c-.715*s,.072-.072*c+.928*s,
    .213-.213*c+.143*s,.715+.285*c+.140*s,.072-.072*c-.283*s,
    .213-.213*c-.787*s,.715-.715*c+.715*s,.072+.928*c+.072*s,
  ];
  const channel=new Float32Array(256),rTone=new Float32Array(256),gTone=new Float32Array(256),bTone=new Float32Array(256),chroma=new Float32Array(256);
  for(let l=0;l<256;l++){
    const x=l/255;
    // Pin the endpoint black/white and use a smooth S-curve instead of
    // multiplying contrast until highlight detail is clipped. This preserves
    // separation between near-white tones in bright camera captures.
    const exposed=x+(brightness-1)*2*x*(1-x);
    channel[l]=clamp(255*(exposed+(contrast-1)*(exposed-.5)*4*exposed*(1-exposed)));
    const shadow=Math.max(0,1-2.2*x),highlight=Math.max(0,(x-.5)*2);
    const edge=Math.min(1,l/18,(255-l)/18);
    const delta=(tone.toe*shadow*(1-shadow*.35)-tone.shoulder*highlight*highlight)*edge;
    rTone[l]=delta+(tone.shadow[0]*shadow+tone.light[0]*highlight)*edge;
    gTone[l]=delta+(tone.shadow[1]*shadow+tone.light[1]*highlight)*edge;
    bTone[l]=delta+(tone.shadow[2]*shadow+tone.light[2]*highlight)*edge;
    // Ease chroma gently towards highlight white and near-black. Unlike a
    // global saturation increase this reduces hard color clipping in prints.
    chroma[l]=1-(film.family==='slide'?.15:.09)*highlight*highlight-.08*shadow*shadow;
  }
  cachedId=id;return cached={channel,rTone,gTone,bTone,chroma,hueMatrix,hueRotate:hue!==0,saturation,sepia,skin:tone.skin,palette:tone.palette};
}

/** The full RGB grade, shared by swatches, review, ordinary Camera and export. */
export function applyBoothFilm(pixels:Uint8ClampedArray,id:BoothFilmId):void {
  if(id==='natural')return;
  const {channel,rTone,gTone,bTone,chroma,hueMatrix:m,hueRotate,saturation,sepia,skin,palette:[redChroma,greenChroma,blueChroma]}=transformFor(id);
  const invSat=1-saturation,invSepia=1-sepia;
  if(saturation===0&&!hueRotate&&!sepia){
    // Exact neutral monochrome path: skip redundant color matrices.
    for(let i=0;i<pixels.length;i+=4){
      if(!pixels[i+3])continue;
      const l=Math.round(.213*channel[pixels[i]]+.715*channel[pixels[i+1]]+.072*channel[pixels[i+2]]);
      pixels[i]=l+rTone[l];pixels[i+1]=l+gTone[l];pixels[i+2]=l+bTone[l];
    }
    return;
  }
  for(let i=0;i<pixels.length;i+=4){
    if(!pixels[i+3])continue;
    const sr=pixels[i],sg=pixels[i+1],sb=pixels[i+2];
    const r0=channel[sr],g0=channel[sg],b0=channel[sb];
    const gray=(.213*r0+.715*g0+.072*b0)*invSat;
    const r=clamp(gray+r0*saturation),g=clamp(gray+g0*saturation),b=clamp(gray+b0*saturation);
    let rr=r,gg=g,bb=b;
    if(sepia!==0){
      rr=clamp(r*invSepia+(.393*r+.769*g+.189*b)*sepia);
      gg=clamp(g*invSepia+(.349*r+.686*g+.168*b)*sepia);
      bb=clamp(b*invSepia+(.272*r+.534*g+.131*b)*sepia);
    }
    const ro=hueRotate?clamp(m[0]*rr+m[1]*gg+m[2]*bb):rr;
    const go=hueRotate?clamp(m[3]*rr+m[4]*gg+m[5]*bb):gg;
    const bo=hueRotate?clamp(m[6]*rr+m[7]*gg+m[8]*bb):bb;
    const l=Math.round(.213*ro+.715*go+.072*bo);
    // Keep a natural skin chroma relationship without face recognition.
    // Hue-specific palette changes otherwise make digital-camera-inspired
    // green/blue landscape and muted documentary looks visibly distinct.
    const skinMix=skin&&sr>sg+5&&sg>sb+2&&sr-sb<95&&sr-sg<65&&sr>65&&sr<250?skin:0;
    const skinL=skinMix ? .213*sr+.715*sg+.072*sb : 0, keep=1-skinMix, c=chroma[l]*keep;
    pixels[i]=l+rTone[l]+(ro-l)*c*redChroma+skinMix*(sr-skinL);
    pixels[i+1]=l+gTone[l]+(go-l)*c*greenChroma+skinMix*(sg-skinL);
    pixels[i+2]=l+bTone[l]+(bo-l)*c*blueChroma+skinMix*(sb-skinL);
  }
}

/** A palette of exact output colors for lightweight vector thumbnails.
 * Do not instantiate 34 CSS filter layers or decode sample photographs. */
export function gradeBoothPalette(colors:readonly string[],id:BoothFilmId):string[]{
  const raw=new Uint8ClampedArray(colors.length*4);
  colors.forEach((hex,i)=>{const n=Number.parseInt(hex.slice(1),16);raw[i*4]=(n>>16)&255;raw[i*4+1]=(n>>8)&255;raw[i*4+2]=n&255;raw[i*4+3]=255;});
  applyBoothFilm(raw,id);
  return colors.map((_,i)=>`#${[...raw.subarray(i*4,i*4+3)].map(v=>v.toString(16).padStart(2,'0')).join('')}`);
}
