/** Original film-inspired looks, not manufacturer LUTs or calibrated film response.
 * The same ordered CSS matrix chain is used by live preview and the pixel exporter.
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
  { id:'soft', label:'Soft Portrait', brightness:1.035, contrast:.95, saturation:.95, sepia:.045, hue:0, family:'portrait', swatch:'#ecd0bc' },
  { id:'instant', label:'Instant', brightness:1.025, contrast:.87, saturation:1.08, sepia:.10, hue:3, family:'creative', swatch:'#d9bc8d' },
  { id:'vintage', label:'Vintage 90', brightness:1.015, contrast:.91, saturation:.78, sepia:.20, hue:-5, family:'negative', swatch:'#bfa17b' },
  { id:'cinema', label:'Cinema', brightness:.99, contrast:1.13, saturation:.83, sepia:.09, hue:-7, family:'cinema', swatch:'#a78362' },
  { id:'cool', label:'Muted Film', brightness:1.01, contrast:1.06, saturation:.70, sepia:0, hue:7, family:'negative', swatch:'#8498b2' },
  { id:'vivid', label:'Vivid', brightness:1.01, contrast:1.12, saturation:1.26, sepia:0, hue:-2, family:'slide', swatch:'#c95060' },
  { id:'mono', label:'B&W', brightness:1.02, contrast:1.12, saturation:0, sepia:0, hue:0, family:'mono', swatch:'#777777' },
  { id:'noir', label:'Noir', brightness:.94, contrast:1.25, saturation:0, sepia:.025, hue:0, family:'mono', swatch:'#333333' },
  { id:'sepia', label:'Màu nâu cổ', brightness:1.03, contrast:.94, saturation:.50, sepia:.70, hue:0, family:'creative', swatch:'#a17d52' },
  { id:'portrait400', label:'Portrait 400', brightness:1.015, contrast:.96, saturation:.99, sepia:.03, hue:-2, family:'portrait', swatch:'#c99279' },
  { id:'rose', label:'Rose Portrait', brightness:1.05, contrast:.92, saturation:.92, sepia:.055, hue:-9, family:'portrait', swatch:'#dea5ab' },
  { id:'pearl', label:'Pearl', brightness:1.035, contrast:.90, saturation:.84, sepia:.025, hue:4, family:'portrait', swatch:'#d6c6c5' },
  { id:'sunlit200', label:'Sunlit 200', brightness:1.02, contrast:1.09, saturation:1.13, sepia:.17, hue:-5, family:'negative', swatch:'#d99944' },
  { id:'journal', label:'Journal', brightness:1.00, contrast:1.12, saturation:.81, sepia:.03, hue:8, family:'negative', swatch:'#7d8d8c' },
  { id:'everyday', label:'Everyday Neg', brightness:1.02, contrast:1.16, saturation:1.04, sepia:.025, hue:-4, family:'negative', swatch:'#b58e67' },
  { id:'amberarchive', label:'Amber Archive', brightness:1.00, contrast:1.08, saturation:.86, sepia:.24, hue:2, family:'negative', swatch:'#ac8158' },
  { id:'fadedprint', label:'Faded Print', brightness:1.025, contrast:.86, saturation:.82, sepia:.08, hue:5, family:'negative', swatch:'#bcb49d' },
  { id:'vivid100', label:'Vivid 100', brightness:1.0, contrast:1.13, saturation:1.28, sepia:.015, hue:3, family:'slide', swatch:'#b5493c' },
  { id:'slide100', label:'Slide 100', brightness:1.0, contrast:1.08, saturation:1.14, sepia:0, hue:0, family:'slide', swatch:'#568f9b' },
  { id:'natureslide', label:'Nature Slide', brightness:.985, contrast:1.18, saturation:1.24, sepia:0, hue:7, family:'slide', swatch:'#54875f' },
  { id:'nighttungsten', label:'Night Tungsten', brightness:1.025, contrast:1.08, saturation:.88, sepia:0, hue:16, family:'cinema', swatch:'#728da9' },
  { id:'cinemasoft', label:'Cinema Soft', brightness:1.01, contrast:.94, saturation:.85, sepia:.03, hue:4, family:'cinema', swatch:'#899585' },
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
const clamp=(v:number)=>Math.max(0,Math.min(255,v));
type Tone = {toe:number;shoulder:number;shadow:[number,number,number];light:[number,number,number];skin:boolean};
/** Original, restrained tone curves / split tones, expressed in byte values.
 * Physical film look depends on exposure, stock, processing and scanner; these
 * are creative choices not measured film stock transforms. */
const familyTone:Record<BoothFilmFamily,Tone> = {
  neutral:{toe:0,shoulder:0,shadow:[0,0,0],light:[0,0,0],skin:false},
  portrait:{toe:3,shoulder:5,shadow:[0,1,2],light:[2,0,-1],skin:true},
  negative:{toe:4,shoulder:3,shadow:[0,1,2],light:[2,0,-2],skin:true},
  slide:{toe:-2,shoulder:2,shadow:[-1,0,1],light:[1,1,0],skin:true},
  cinema:{toe:2,shoulder:5,shadow:[-2,1,3],light:[2,0,-2],skin:true},
  mono:{toe:0,shoulder:2,shadow:[0,0,0],light:[0,0,0],skin:false},
  creative:{toe:2,shoulder:3,shadow:[0,0,0],light:[0,0,0],skin:false},
};
const customTones:Partial<Record<BoothFilmId,Tone>> = {
  portrait400:{toe:3,shoulder:7,shadow:[0,0,1],light:[2,0,-1],skin:true},
  golden:{toe:3,shoulder:3,shadow:[0,0,-1],light:[5,1,-4],skin:true},
  sunlit200:{toe:4,shoulder:4,shadow:[1,0,-1],light:[5,2,-4],skin:true},
  journal:{toe:-1,shoulder:4,shadow:[-3,1,4],light:[1,0,-1],skin:true},
  amberarchive:{toe:3,shoulder:5,shadow:[1,0,-1],light:[4,1,-3],skin:true},
  slide100:{toe:-1,shoulder:1,shadow:[0,0,0],light:[0,0,0],skin:true},
  nighttungsten:{toe:1,shoulder:7,shadow:[-5,0,8],light:[-1,0,2],skin:true},
  cinemasoft:{toe:6,shoulder:7,shadow:[-1,2,3],light:[2,0,-2],skin:true},
  silverbleach:{toe:-1,shoulder:5,shadow:[-2,0,3],light:[1,0,-1],skin:true},
  metrofade:{toe:8,shoulder:2,shadow:[-2,1,2],light:[2,0,-1],skin:false},
  dreamprint:{toe:7,shoulder:7,shadow:[0,0,1],light:[4,0,-2],skin:true},
  ember:{toe:-1,shoulder:5,shadow:[3,-1,-2],light:[4,1,-3],skin:false},
};
const toneFor=(film:BoothFilm)=>customTones[film.id]??familyTone[film.family];

/** Standard CSS hue rotate matrix, precomputed once per invocation. */
export function applyBoothFilm(pixels:Uint8ClampedArray,id:BoothFilmId):void {
  if(id==='natural')return;
  const film=getBoothFilm(id),{brightness,contrast,saturation,sepia,hue}=film,tone=toneFor(film);
  const invSat=1-saturation,invSepia=1-sepia,a=hue*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const m=[
    .213+.787*c-.213*s,.715-.715*c-.715*s,.072-.072*c+.928*s,
    .213-.213*c+.143*s,.715+.285*c+.140*s,.072-.072*c-.283*s,
    .213-.213*c-.787*s,.715-.715*c+.715*s,.072+.928*c+.072*s,
  ];
  // Quantized luma transfer tables: evaluated once per selected film, not
  // with expensive powers or branches in every source pixel.
  const tr=new Float32Array(256),tg=new Float32Array(256),tb=new Float32Array(256);
  for(let l=0;l<256;l++){
    const x=l/255, shadow=Math.max(0,1-2.2*x), highlight=Math.max(0,(x-.5)*2);
    const edge=Math.min(1,l/18,(255-l)/18);
    const delta=(tone.toe*shadow*(1-shadow*.35)-tone.shoulder*highlight*highlight)*edge;
    tr[l]=delta+(tone.shadow[0]*shadow+tone.light[0]*highlight)*edge;
    tg[l]=delta+(tone.shadow[1]*shadow+tone.light[1]*highlight)*edge;
    tb[l]=delta+(tone.shadow[2]*shadow+tone.light[2]*highlight)*edge;
  }
  for(let i=0;i<pixels.length;i+=4){
    if(!pixels[i+3])continue;
    const r0=clamp((clamp(pixels[i]*brightness)-127.5)*contrast+127.5);
    const g0=clamp((clamp(pixels[i+1]*brightness)-127.5)*contrast+127.5);
    const b0=clamp((clamp(pixels[i+2]*brightness)-127.5)*contrast+127.5);
    const gray=(.213*r0+.715*g0+.072*b0)*invSat;
    const r=clamp(gray+r0*saturation),g=clamp(gray+g0*saturation),b=clamp(gray+b0*saturation);
    const rr=clamp(r*invSepia+(.393*r+.769*g+.189*b)*sepia);
    const gg=clamp(g*invSepia+(.349*r+.686*g+.168*b)*sepia);
    const bb=clamp(b*invSepia+(.272*r+.534*g+.131*b)*sepia);
    const ro=clamp(m[0]*rr+m[1]*gg+m[2]*bb),go=clamp(m[3]*rr+m[4]*gg+m[5]*bb),bo=clamp(m[6]*rr+m[7]*gg+m[8]*bb);
    const l=Math.min(255,Math.max(0,Math.round(.213*ro+.715*go+.072*bo)));
    // Soft neutralization on plausible warm skin tones for non-experimental
    // colors; not a face detector, no localization or face modification.
    const sr=pixels[i],sg=pixels[i+1],sb=pixels[i+2];
    const skinMix=tone.skin&&sr>sg+5&&sg>sb+2&&sr-sb<95&&sr-sg<65&&sr>65&&sr<250?.12:0;
    const skinL=.213*sr+.715*sg+.072*sb;
    pixels[i]=ro+tr[l]+skinMix*((sr-skinL)-(ro-l));
    pixels[i+1]=go+tg[l]+skinMix*((sg-skinL)-(go-l));
    pixels[i+2]=bo+tb[l]+skinMix*((sb-skinL)-(bo-l));
  }
}
