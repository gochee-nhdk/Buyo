/** Original local-only studio designs. No downloaded artwork, model or font. */
export const BOOTH_LAYOUTS = [
  { id: 'strip-3', label: '3 ảnh dọc', rows: 3, columns: 1, count: 3 },
  { id: 'wide-3', label: '3 ảnh ngang', rows: 1, columns: 3, count: 3 },
  { id: 'strip-4', label: '4 ảnh dọc', rows: 4, columns: 1, count: 4 },
  { id: 'grid-4', label: '4 ảnh 2×2', rows: 2, columns: 2, count: 4 },
  { id: 'grid-6', label: '6 ảnh 2×3', rows: 3, columns: 2, count: 6 },
  { id: 'wide-6', label: '6 ảnh 3×2', rows: 2, columns: 3, count: 6 },
] as const;
export type BoothLayoutId = typeof BOOTH_LAYOUTS[number]['id'];

export const BOOTH_FRAMES_STYLES = [
  { id: 'classic', label: 'Classic', caption: '', background: '#ffffff', accent: '#222222', accent2: '#dedede', motif: 'none' },
  { id: 'sweet', label: 'Sweetheart', caption: 'LITTLE MOMENTS', background: '#fce7ee', accent: '#c64775', accent2: '#ff97b5', motif: 'hearts' },
  { id: 'noir', label: 'Darkroom', caption: 'AFTER HOURS', background: '#17191f', accent: '#f2e5cc', accent2: '#777a82', motif: 'film' },
  { id: 'analog', label: 'Film 35', caption: 'THE GOOD OLD DAYS', background: '#f3e4cc', accent: '#6e4932', accent2: '#bb8c59', motif: 'film' },
  { id: 'cosmic', label: 'Stardust', caption: 'OUT OF THIS WORLD', background: '#24213f', accent: '#d7c9ff', accent2: '#8076cf', motif: 'stars' },
  { id: 'botanical', label: 'Botanical', caption: 'GROW TOGETHER', background: '#e0ebd9', accent: '#48684b', accent2: '#99b59a', motif: 'leaves' },
  { id: 'ocean', label: 'Blue Hour', caption: 'STAY BLUE', background: '#dbe9ff', accent: '#3659a5', accent2: '#8cacf9', motif: 'waves' },
  { id: 'pop', label: 'Color Pop', caption: 'MAKE IT FUN', background: '#fff0bc', accent: '#a43726', accent2: '#4b82b8', motif: 'confetti' },
  { id: 'editorial', label: 'Editorial', caption: 'THE STUDIO', background: '#ecebea', accent: '#38343a', accent2: '#ac9ea1', motif: 'lines' },
] as const;
export type BoothFrameId = typeof BOOTH_FRAMES_STYLES[number]['id'];
export type BoothFrameStyle = typeof BOOTH_FRAMES_STYLES[number];

interface FilmSettings { brightness: number; contrast: number; saturation: number; sepia: number; }
export const BOOTH_FILMS = [
  { id: 'natural', label: 'Tự nhiên', brightness: 1, contrast: 1, saturation: 1, sepia: 0, swatch: '#c7a38c' },
  { id: 'golden', label: 'Golden', brightness: 1.05, contrast: 1.03, saturation: .92, sepia: .21, swatch: '#d9a067' },
  { id: 'soft', label: 'Soft Portrait', brightness: 1.08, contrast: .91, saturation: .89, sepia: .08, swatch: '#ecd0bc' },
  { id: 'instant', label: 'Instant', brightness: 1.04, contrast: .86, saturation: 1.16, sepia: .13, swatch: '#d9bc8d' },
  { id: 'vintage', label: 'Vintage 90', brightness: 1.02, contrast: .90, saturation: .72, sepia: .36, swatch: '#bfa17b' },
  { id: 'cinema', label: 'Cinema', brightness: .97, contrast: 1.22, saturation: .76, sepia: .17, swatch: '#a78362' },
  { id: 'cool', label: 'Muted Film', brightness: 1.01, contrast: 1.08, saturation: .65, sepia: 0, swatch: '#8498b2' },
  { id: 'vivid', label: 'Vivid', brightness: 1.02, contrast: 1.12, saturation: 1.34, sepia: 0, swatch: '#c95060' },
  { id: 'mono', label: 'B&W', brightness: 1.02, contrast: 1.12, saturation: 0, sepia: 0, swatch: '#777777' },
  { id: 'noir', label: 'Noir', brightness: .91, contrast: 1.3, saturation: 0, sepia: .03, swatch: '#333333' },
  { id: 'sepia', label: 'Màu nâu cổ', brightness: 1.03, contrast: .93, saturation: .5, sepia: .7, swatch: '#a17d52' },
] as const satisfies readonly (FilmSettings & {id: string;label:string;swatch:string})[];
export type BoothFilmId = typeof BOOTH_FILMS[number]['id'];
export type BoothFilm = typeof BOOTH_FILMS[number];

export interface BoothDesign { layout: BoothLayoutId; frame: BoothFrameId; film: BoothFilmId; }
export const DEFAULT_BOOTH_DESIGN: BoothDesign = { layout: 'strip-3', frame: 'classic', film: 'natural' };
export const getBoothLayout = (id: BoothLayoutId) => BOOTH_LAYOUTS.find(item => item.id === id) ?? BOOTH_LAYOUTS[0];
export const getBoothFrame = (id: BoothFrameId): BoothFrameStyle => BOOTH_FRAMES_STYLES.find(item => item.id === id) ?? BOOTH_FRAMES_STYLES[0];
export const getBoothFilm = (id: BoothFilmId): BoothFilm => BOOTH_FILMS.find(item => item.id === id) ?? BOOTH_FILMS[0];

export const boothFilmCss = (film: BoothFilmId) => {
  if (film === 'natural') return 'none';
  const f = getBoothFilm(film);
  return `brightness(${f.brightness}) contrast(${f.contrast}) saturate(${f.saturation}) sepia(${f.sepia})`;
};
const clamp = (v: number) => Math.max(0, Math.min(255, v));

/** Match the standard CSS filter chain in browsers lacking 2D canvas filters
 * (or whenever a tile is already being read back). Alpha is never modified. */
export function applyBoothFilm(pixels: Uint8ClampedArray, id: BoothFilmId): void {
  if (id === 'natural') return;
  const {brightness,contrast,saturation,sepia} = getBoothFilm(id);
  const inverseSaturation = 1 - saturation, inverseSepia = 1 - sepia;
  for(let i=0;i<pixels.length;i+=4) {
    if (!pixels[i+3]) continue;
    const r0=clamp((clamp(pixels[i]*brightness)-127.5)*contrast+127.5);
    const g0=clamp((clamp(pixels[i+1]*brightness)-127.5)*contrast+127.5);
    const b0=clamp((clamp(pixels[i+2]*brightness)-127.5)*contrast+127.5);
    const gray=(.213*r0+.715*g0+.072*b0)*inverseSaturation;
    const r=clamp(gray+r0*saturation),g=clamp(gray+g0*saturation),b=clamp(gray+b0*saturation);
    pixels[i]=r*inverseSepia+(.393*r+.769*g+.189*b)*sepia;
    pixels[i+1]=g*inverseSepia+(.349*r+.686*g+.168*b)*sepia;
    pixels[i+2]=b*inverseSepia+(.272*r+.534*g+.131*b)*sepia;
  }
}

/** Decorative vector frame behind tiles. Motifs do not obscure photographs,
 * do not depend on emoji fonts, and never load an external graphic. */
export function drawBoothFrame(ctx: CanvasRenderingContext2D, style: BoothFrameStyle,
  width: number, height: number, margin: number, footer: number): void {
  ctx.fillStyle = style.background; ctx.fillRect(0,0,width,height);
  if (style.motif === 'none') return;
  ctx.save();
  try {
    const unit=Math.max(1,Math.min(margin*.62, width*.065, height*.065)), half=unit/2;
    const at=[{x:margin*.5,y:margin*.5},{x:width-margin*.5,y:margin*.5},{x:margin*.5,y:height-margin*.5},{x:width-margin*.5,y:height-margin*.5}];
    ctx.fillStyle=style.accent2; ctx.strokeStyle=style.accent; ctx.lineWidth=Math.max(1,unit*.07);
    ctx.lineCap='round'; ctx.lineJoin='round';
    const mark=(x:number,y:number) => {
      ctx.save();ctx.translate(x,y);
      ctx.beginPath();
      if(style.motif==='hearts'){
        ctx.moveTo(0,half);ctx.bezierCurveTo(-unit,-half,-half,-unit,0,-half*.4);
        ctx.bezierCurveTo(half,-unit,unit,-half,0,half);ctx.fill();
      }else if(style.motif==='stars'){
        ctx.moveTo(0,-half);ctx.quadraticCurveTo(unit*.12,-unit*.10,half,0);ctx.quadraticCurveTo(unit*.12,unit*.10,0,half);ctx.quadraticCurveTo(-unit*.12,unit*.10,-half,0);ctx.quadraticCurveTo(-unit*.12,-unit*.10,0,-half);ctx.fill();
      }else if(style.motif==='leaves'){
        ctx.ellipse(0,0,half*.64,half,Math.PI/4,0,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.moveTo(-half*.7,half*.7);ctx.lineTo(half*.8,-half*.8);ctx.stroke();
      }else if(style.motif==='waves'){
        for(let j=-1;j<=1;j++){ctx.beginPath();ctx.moveTo(-half,j*unit*.25);ctx.bezierCurveTo(-half*.33,j*unit*.25-unit*.22,half*.33,j*unit*.25+unit*.22,half,j*unit*.25);ctx.stroke();}
      }else if(style.motif==='confetti'){
        ctx.rotate(-.4);ctx.fillRect(-half*.75,-half*.2,unit*.6,unit*.22);ctx.rotate(1.2);ctx.fillStyle=style.accent;ctx.fillRect(-half*.5,-half*.1,unit*.48,unit*.18);ctx.fillStyle=style.accent2;
      }else if(style.motif==='lines'){
        ctx.moveTo(-half,0);ctx.lineTo(half,0);ctx.stroke();
      }
      ctx.restore();
    };
    if(style.motif==='film'){
      const spacing=unit*2.6;
      for(let y=margin*.5;y<height-margin*.4;y+=Math.max(spacing,8)){
        ctx.fillRect(margin*.26,y-unit*.21,margin*.48,unit*.42);
        ctx.fillRect(width-margin*.74,y-unit*.21,margin*.48,unit*.42);
      }
    } else at.forEach(({x,y})=>mark(x,y));
    if(footer>0){
      ctx.fillStyle=style.accent;
      ctx.font=`600 ${Math.max(5, Math.min(footer*.36, width*.039))}px system-ui, sans-serif`;
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(style.caption,width/2,height-margin-footer/2,width-margin*2);
      ctx.fillStyle=style.accent2;
      const rule=Math.min(width*.08,margin*.9);
      ctx.fillRect(width/2-rule/2,height-margin-footer*.13,rule,Math.max(1,unit*.045));
    }
  } finally { ctx.restore(); }
}
