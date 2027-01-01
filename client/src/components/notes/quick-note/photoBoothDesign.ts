/** Original local-only studio designs. No downloaded artwork, model or font. */
/** Grid spans are shared by live preview, thumbnails and final export.
 * Each rectangle is an integer half/open cell span; photos never overlap. */
export interface BoothTile { column: number; row: number; columns: number; rows: number; }
const tile = (column:number,row:number,columns=1,rows=1):BoothTile=>({column,row,columns,rows});
const regular = (rows:number,columns:number):BoothTile[]=>Array.from({length:rows*columns},(_,i)=>tile(i%columns,Math.floor(i/columns)));
export const BOOTH_LAYOUTS = [
  { id: 'strip-3', label: '3 ảnh dọc', rows: 3, columns: 1, count: 3, tiles: regular(3,1) },
  { id: 'wide-3', label: '3 ảnh ngang', rows: 1, columns: 3, count: 3, tiles: regular(1,3) },
  { id: 'hero-3', label: '3 ảnh Hero', rows: 2, columns: 3, count: 3, tiles: [tile(0,0,2,2),tile(2,0),tile(2,1)] },
  { id: 'story-3', label: '3 ảnh Story', rows: 3, columns: 2, count: 3, tiles: [tile(0,0,2,2),tile(0,2),tile(1,2)] },
  { id: 'strip-4', label: '4 ảnh dọc', rows: 4, columns: 1, count: 4, tiles: regular(4,1) },
  { id: 'grid-4', label: '4 ảnh 2×2', rows: 2, columns: 2, count: 4, tiles: regular(2,2) },
  { id: 'feature-4', label: '4 ảnh Gallery', rows: 3, columns: 4, count: 4, tiles: [tile(0,0,3,3),tile(3,0),tile(3,1),tile(3,2)] },
  { id: 'story-4', label: '4 ảnh Story', rows: 4, columns: 3, count: 4, tiles: [tile(0,0,3,3),tile(0,3),tile(1,3),tile(2,3)] },
  { id: 'duo-4', label: '4 ảnh Duo', rows: 2, columns: 5, count: 4, tiles: [tile(0,0,2,2),tile(2,0),tile(2,1),tile(3,0,2,2)] },
  { id: 'grid-6', label: '6 ảnh 2×3', rows: 3, columns: 2, count: 6, tiles: regular(3,2) },
  { id: 'wide-6', label: '6 ảnh 3×2', rows: 2, columns: 3, count: 6, tiles: regular(2,3) },
  { id: 'bento-6', label: '6 ảnh Bento', rows: 3, columns: 3, count: 6, tiles: [tile(0,0,2,2),tile(2,0),tile(2,1),tile(0,2),tile(1,2),tile(2,2)] },
  { id: 'duo-6', label: '6 ảnh Duo', rows: 3, columns: 4, count: 6, tiles: [tile(0,0,2,2),tile(2,0,2,2),tile(0,2),tile(1,2),tile(2,2),tile(3,2)] },
  { id: 'portrait-6', label: '6 ảnh Album', rows: 4, columns: 3, count: 6, tiles: [tile(0,0,2,2),tile(2,0),tile(2,1),tile(0,2,2,2),tile(2,2),tile(2,3)] },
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
  { id: 'champagne', label: 'Champagne', caption: 'A MOMENT TO REMEMBER', background: '#f5efe3', accent: '#765d36', accent2: '#c2a46d', motif: 'deco' },
  { id: 'sakura', label: 'Sakura', caption: 'BLOOM SOFTLY', background: '#f7e6e8', accent: '#9f4c68', accent2: '#e7a0b8', motif: 'petals' },
  { id: 'midnight', label: 'Moonlight', caption: 'UNDER THE SAME SKY', background: '#182a40', accent: '#d6e5f5', accent2: '#8ca4cb', motif: 'moon' },
  { id: 'pearl', label: 'Pearl Lace', caption: 'TIMELESS', background: '#f5eff7', accent: '#6a527d', accent2: '#bba7ca', motif: 'lace' },
  { id: 'mosaic', label: 'Mosaic', caption: 'PIECES OF US', background: '#e7eadf', accent: '#304c6e', accent2: '#c47656', motif: 'diamonds' },
  { id: 'postcard', label: 'Postcard', caption: 'WISH YOU WERE HERE', background: '#f7eddc', accent: '#a13d34', accent2: '#577c9e', motif: 'postage' },
  { id: 'neon', label: 'Neon Club', caption: 'AFTER THE LIGHTS', background: '#201a35', accent: '#f8b8ec', accent2: '#5ce1df', motif: 'neon' },
  { id: 'terracotta', label: 'Sunset', caption: 'SLOW DAYS', background: '#f3dfce', accent: '#8e4b36', accent2: '#ca8b5b', motif: 'sun' },
  { id: 'jade', label: 'Jade Garden', caption: 'STILL GROWING', background: '#e3eee5', accent: '#35674f', accent2: '#82b5a1', motif: 'clouds' },
  { id: 'ribbon', label: 'Ribbon', caption: 'TIED TOGETHER', background: '#f9e8ef', accent: '#9e5479', accent2: '#dca0bd', motif: 'bows' },
  { id: 'notebook', label: 'Notebook', caption: 'FIELD NOTES', background: '#f6f3e9', accent: '#535750', accent2: '#a8aea1', motif: 'notebook' },
  { id: 'frost', label: 'Frost', caption: 'THE QUIET SEASON', background: '#e9f3fa', accent: '#436c94', accent2: '#9bbdd7', motif: 'snow' },
  { id: 'porcelain', label: 'Porcelain', caption: 'BLUE & WHITE', background: '#f1f5f9', accent: '#284d83', accent2: '#7195ca', motif: 'porcelain' },
  { id: 'daisy', label: 'Daisy Day', caption: 'HERE COMES THE SUN', background: '#fff3d4', accent: '#82613b', accent2: '#dfb75c', motif: 'daisies' },
] as const;
export type BoothFrameId = typeof BOOTH_FRAMES_STYLES[number]['id'];
export type BoothFrameStyle = typeof BOOTH_FRAMES_STYLES[number];

import type { BoothFilmId } from './photoBoothFilm';
export { BOOTH_FILMS, BOOTH_FILM_FAMILIES, getBoothFilm, boothFilmCss, applyBoothFilm, gradeBoothPalette, getBoothFilmDescription } from './photoBoothFilm';
export type { BoothFilm, BoothFilmId, BoothFilmFamily } from './photoBoothFilm';

export interface BoothDesign { layout: BoothLayoutId; frame: BoothFrameId; film: BoothFilmId; }
export const DEFAULT_BOOTH_DESIGN: BoothDesign = { layout: 'strip-3', frame: 'classic', film: 'natural' };
export const getBoothLayout = (id: BoothLayoutId) => BOOTH_LAYOUTS.find(item => item.id === id) ?? BOOTH_LAYOUTS[0];
export const getBoothFrame = (id: BoothFrameId): BoothFrameStyle => BOOTH_FRAMES_STYLES.find(item => item.id === id) ?? BOOTH_FRAMES_STYLES[0];
/** Decorative vector frame behind tiles. Motifs are original paths, with
 * restrained border detailing scaled to the actual safely rendered margin.
 * The same renderer drives thumbnails, live composition and final JPEG. */
export function drawBoothFrame(ctx: CanvasRenderingContext2D, style: BoothFrameStyle,
  width: number, height: number, margin: number, footer: number): void {
  ctx.fillStyle = style.background; ctx.fillRect(0,0,width,height);
  if (style.motif === 'none') return; // Classic intentionally remains plain white.
  ctx.save();
  try {
    const unit=Math.max(1,Math.min(margin*.69,width*.065,height*.065)), half=unit/2;
    const a=style.accent,b=style.accent2,motif=style.motif;
    ctx.lineCap='round';ctx.lineJoin='round';
    const line=(x:number,y:number,x2:number,y2:number)=>{
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();
    };
    const dot=(x:number,y:number,r:number)=>{
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    };
    const star=(x:number,y:number,r:number)=>{
      ctx.beginPath();ctx.moveTo(x,y-r);
      ctx.quadraticCurveTo(x+r*.2,y-r*.2,x+r,y);
      ctx.quadraticCurveTo(x+r*.2,y+r*.2,x,y+r);
      ctx.quadraticCurveTo(x-r*.2,y+r*.2,x-r,y);
      ctx.quadraticCurveTo(x-r*.2,y-r*.2,x,y-r);ctx.fill();
    };
    const border=(offset:number,color:string,weight:number)=>{
      const w=width-offset*2,h=height-offset*2;
      if(w<=0||h<=0)return;
      ctx.strokeStyle=color;ctx.lineWidth=Math.max(.6,weight);
      ctx.strokeRect(offset,offset,w,h);
    };
    // Decorate the outer margin only, well away from photography. The double
    // rules make even the small thumbnails read as a designed paper/print.
    if(motif!=='film'&&motif!=='postage'&&motif!=='neon'){
      border(margin*.14,b,unit*.045);
      if(motif==='deco'||motif==='lines'||motif==='porcelain')border(margin*.30,a,unit*.035);
    }
    if(motif==='neon'){
      border(margin*.18,a,unit*.085);border(margin*.36,b,unit*.055);
    }
    if(motif==='postage'){
      border(margin*.18,a,unit*.045);
      // Airmail stripes, never painted in the photograph region.
      const step=Math.max(2,unit*.76);
      for(let i=0,x=margin*.8;x<width-margin*.8&&i<128;i++,x+=step){
        ctx.fillStyle=i%2===0?a:b;
        ctx.beginPath();ctx.moveTo(x,margin*.09);ctx.lineTo(x+step*.48,margin*.09);ctx.lineTo(x+step*.1,margin*.34);ctx.lineTo(x-step*.38,margin*.34);ctx.closePath();ctx.fill();
        ctx.beginPath();ctx.moveTo(x,height-margin*.09);ctx.lineTo(x+step*.48,height-margin*.09);ctx.lineTo(x+step*.1,height-margin*.34);ctx.lineTo(x-step*.38,height-margin*.34);ctx.closePath();ctx.fill();
      }
    }
    // Each family earns a distinct paper treatment, not merely a new
    // background color. Keep detail inside the perimeter so nothing covers
    // photos or their actual aspect ratio, and bound repetition on long strips.
    const railStop=Math.max(margin*1.4,height-margin-footer-margin*.3);
    const railStep=Math.max(3,unit*1.18);
    const railPattern=(draw:(x:number,y:number,index:number,side:number)=>void)=>{
      for(let i=0,y=margin*1.35;y<railStop&&i<72;i++,y+=railStep){
        draw(margin*.22,y,i,1);draw(width-margin*.22,y,i,-1);
      }
    };
    if(['hearts','bows','petals','daisies','lace'].includes(motif)){
      ctx.globalAlpha=.45;ctx.strokeStyle=b;ctx.lineWidth=Math.max(.6,unit*.04);
      railPattern((x,y,_i,side)=>{
        ctx.beginPath();ctx.moveTo(x,y-railStep*.44);
        ctx.bezierCurveTo(x+side*margin*.36,y-railStep*.22,x+side*margin*.36,y+railStep*.22,x,y+railStep*.44);ctx.stroke();
      });
      ctx.globalAlpha=1;
    }else if(motif==='stars'||motif==='moon'){
      ctx.globalAlpha=.62;
      railPattern((x,y,i,side)=>{
        ctx.fillStyle=i%3===0?a:b;
        dot(x+side*margin*(i%3===0?.29:.12),y+(i%2?unit*.16:-unit*.16),Math.max(.7,unit*(i%3===0?.09:.05)));
      });
      ctx.globalAlpha=1;
    }else if(['leaves','waves','sun','clouds'].includes(motif)){
      ctx.globalAlpha=.42;ctx.lineWidth=Math.max(.6,unit*.055);ctx.strokeStyle=b;
      railPattern((x,y,i,side)=>{
        ctx.beginPath();ctx.moveTo(x,y);
        ctx.bezierCurveTo(x+side*margin*.55,y-railStep*.36,x+side*margin*.16,y-railStep*.6,x+side*margin*.34,y-railStep*.96);ctx.stroke();
        if(motif==='leaves'&&i%2===0){ctx.fillStyle=b;ctx.beginPath();ctx.ellipse(x+side*margin*.26,y,unit*.065,unit*.18,side*.55,0,Math.PI*2);ctx.fill();}
      });
      ctx.globalAlpha=1;
    }else if(motif==='diamonds'||motif==='confetti'||motif==='neon'){
      ctx.globalAlpha=.72;
      railPattern((x,y,i,side)=>{
        ctx.fillStyle=i%2?a:b;
        const w=margin*.16,h=unit*(i%3===0?.40:.19);
        ctx.fillRect(x+side*margin*.03-w/2,y-h/2,w,h);
      });
      ctx.globalAlpha=1;
    }else if(motif==='deco'||motif==='porcelain'||motif==='notebook'){
      ctx.strokeStyle=b;ctx.lineWidth=Math.max(.6,unit*.035);ctx.globalAlpha=.58;
      railPattern((x,y,i,side)=>{
        const depth=margin*(i%3===0?.18:.09);
        line(x,y,x+side*depth,y);
        if(i%3===0)dot(x+side*depth,y,Math.max(.5,unit*.045));
      });
      ctx.globalAlpha=1;
    }
    const mark=(x:number,y:number,rotation=0)=>{
      ctx.save();
      try{
        ctx.translate(x,y);ctx.rotate(rotation);
        ctx.fillStyle=b;ctx.strokeStyle=a;ctx.lineWidth=Math.max(.75,unit*.07);
        const leaf=()=>{
          ctx.beginPath();ctx.ellipse(0,0,half*.63,half,Math.PI/4,0,Math.PI*2);ctx.fill();
          line(-half*.72,half*.72,half*.8,-half*.8);
        };
        switch(motif){
          case 'hearts':
            ctx.beginPath();ctx.moveTo(0,half);ctx.bezierCurveTo(-unit,-half,-half,-unit,0,-half*.4);ctx.bezierCurveTo(half,-unit,unit,-half,0,half);ctx.fill();break;
          case 'stars':
            star(0,0,half);ctx.fillStyle=a;dot(half*.74,-half*.77,unit*.085);break;
          case 'leaves':
            leaf();ctx.save();ctx.translate(half*.49,half*.24);ctx.rotate(1.4);ctx.scale(.62,.62);leaf();ctx.restore();break;
          case 'waves':
            for(let j=-1;j<=1;j++){ctx.beginPath();ctx.moveTo(-half,j*unit*.22);ctx.bezierCurveTo(-half*.34,j*unit*.22-unit*.24,half*.34,j*unit*.22+unit*.24,half,j*unit*.22);ctx.stroke();}break;
          case 'confetti':
            ctx.rotate(-.4);ctx.fillRect(-half*.75,-half*.2,unit*.6,unit*.22);ctx.rotate(1.2);ctx.fillStyle=a;ctx.fillRect(-half*.5,-half*.1,unit*.48,unit*.18);ctx.fillStyle=b;dot(half*.73,-half*.61,unit*.1);break;
          case 'lines':
            line(-half,-unit*.11,half,-unit*.11);ctx.strokeStyle=b;line(-half*.55,unit*.13,half*.55,unit*.13);break;
          case 'deco':
            for(let i=-2;i<=2;i++){const angle=-Math.PI/2+i*.32;line(0,half*.68,Math.cos(angle)*half,half*.54+Math.sin(angle)*unit*.71);}
            ctx.beginPath();ctx.arc(0,half*.50,unit*.49,Math.PI*1.16,Math.PI*1.84);ctx.stroke();ctx.fillStyle=a;dot(0,half*.65,unit*.08);break;
          case 'petals':
          case 'daisies': {
            const petals=motif==='petals'?5:8;
            for(let i=0;i<petals;i++){
              ctx.save();ctx.rotate(i*2*Math.PI/petals);
              ctx.beginPath();ctx.ellipse(0,-unit*.25,unit*.12,unit*.23,0,0,Math.PI*2);ctx.fill();ctx.restore();
            }
            ctx.fillStyle=a;dot(0,0,unit*.115);break;
          }
          case 'moon':
            ctx.beginPath();ctx.arc(-unit*.08,0,unit*.4,Math.PI*.16,Math.PI*1.74,false);
            ctx.quadraticCurveTo(-unit*.29,0,unit*.29,unit*.18);ctx.closePath();ctx.fill();ctx.fillStyle=a;star(unit*.34,-unit*.32,unit*.13);break;
          case 'lace':
            for(let i=0;i<6;i++){ctx.save();ctx.rotate(i*Math.PI/3);ctx.beginPath();ctx.arc(0,-unit*.23,unit*.17,0,2*Math.PI);ctx.stroke();ctx.restore();}
            ctx.fillStyle=a;dot(0,0,unit*.09);break;
          case 'diamonds':
            ctx.beginPath();ctx.moveTo(0,-half);ctx.lineTo(half,0);ctx.lineTo(0,half);ctx.lineTo(-half,0);ctx.closePath();ctx.fill();
            ctx.strokeStyle=a;ctx.beginPath();ctx.moveTo(0,-unit*.29);ctx.lineTo(unit*.29,0);ctx.lineTo(0,unit*.29);ctx.lineTo(-unit*.29,0);ctx.closePath();ctx.stroke();break;
          case 'postage':
            ctx.strokeRect(-half*.83,-half*.65,unit*.82,unit*.65);ctx.strokeStyle=b;line(-half*.55,-half*.12,half*.55,-half*.12);line(-half*.55,half*.21,half*.3,half*.21);break;
          case 'neon':
            ctx.strokeStyle=b;ctx.lineWidth=unit*.10;ctx.beginPath();ctx.moveTo(-half,half*.6);ctx.lineTo(0,-half);ctx.lineTo(half,half*.6);ctx.stroke();ctx.strokeStyle=a;line(-half*.7,half*.6,half*.7,half*.6);break;
          case 'sun':
            ctx.beginPath();ctx.arc(0,unit*.12,unit*.27,Math.PI,Math.PI*2);ctx.fill();
            for(let i=-3;i<=3;i++){const angle=-Math.PI/2+i*Math.PI/7;line(Math.cos(angle)*unit*.33,unit*.12+Math.sin(angle)*unit*.33,Math.cos(angle)*unit*.48,unit*.12+Math.sin(angle)*unit*.48);}
            line(-half,half*.26,half,half*.26);ctx.strokeStyle=b;line(-half*.64,half*.52,half*.64,half*.52);break;
          case 'clouds':
            ctx.beginPath();ctx.moveTo(-half,unit*.15);ctx.bezierCurveTo(-half,-unit*.11,-unit*.13,-unit*.09,-unit*.18,-unit*.27);ctx.bezierCurveTo(-unit*.12,-unit*.55,unit*.23,-unit*.48,unit*.24,-unit*.19);ctx.bezierCurveTo(half,-unit*.19,half,unit*.15,unit*.29,unit*.15);ctx.closePath();ctx.stroke();ctx.strokeStyle=b;line(-half*.64,unit*.36,half*.66,unit*.36);break;
          case 'bows':
            ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(-unit*.68,-unit*.57,-unit*.62,unit*.34,0,0);ctx.bezierCurveTo(unit*.62,unit*.34,unit*.68,-unit*.57,0,0);ctx.fill();
            ctx.strokeStyle=a;line(0,0,-unit*.24,half);line(0,0,unit*.24,half);ctx.fillStyle=a;dot(0,0,unit*.09);break;
          case 'notebook':
            ctx.strokeStyle=a;ctx.strokeRect(-half*.64,-half*.77,unit*.64,unit*.78);for(let i=-1;i<=1;i++)line(-unit*.20,i*unit*.16,unit*.20,i*unit*.16);break;
          case 'snow':
            for(let i=0;i<6;i++){const theta=i*Math.PI/3;ctx.save();ctx.rotate(theta);line(0,0,0,-half);line(0,-half*.62,-half*.27,-half*.83);line(0,-half*.62,half*.27,-half*.83);ctx.restore();}break;
          case 'porcelain':
            ctx.beginPath();ctx.moveTo(0,-half);ctx.bezierCurveTo(-half,-half,-half,half,0,half);ctx.bezierCurveTo(half,half,half,-half,0,-half);ctx.stroke();ctx.fillStyle=b;dot(0,0,unit*.15);line(-half*.45,-half*.58,half*.45,half*.58);break;
        }
      }finally{ctx.restore();}
    };
    if(motif==='film'){
      const step=Math.max(unit*2.25,8);
      for(let y=margin*.5;y<height-margin*.4;y+=step){
        ctx.fillStyle=b;ctx.fillRect(margin*.25,y-unit*.21,margin*.50,unit*.42);ctx.fillRect(width-margin*.75,y-unit*.21,margin*.50,unit*.42);
        ctx.fillStyle=a;ctx.fillRect(margin*.33,y-unit*.09,margin*.34,unit*.18);ctx.fillRect(width-margin*.67,y-unit*.09,margin*.34,unit*.18);
      }
    }else{
      // Four rotated corner marks and small mid-edge repetitions give a
      // balanced composition, even in very wide and tall photo strips.
      mark(margin*.5,margin*.5);mark(width-margin*.5,margin*.5,Math.PI*.5);
      mark(margin*.5,height-margin*.5,-Math.PI*.5);mark(width-margin*.5,height-margin*.5,Math.PI);
      const edgeMarks=(length:number,draw:(position:number)=>void)=>{
        const count=Math.min(9,Math.floor((length-margin*2)/Math.max(unit*3,10)));
        for(let i=1;i<=count;i++)draw(margin+(length-margin*2)*i/(count+1));
      };
      if(motif!=='postage'){
        const tiny=(x:number,y:number,angle:number)=>{
          ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(.48,.48);mark(0,0);ctx.restore();
        };
        edgeMarks(width,x=>{tiny(x,margin*.5,0);tiny(x,height-margin*.5,Math.PI);});
        edgeMarks(height,y=>{tiny(margin*.5,y,-Math.PI*.5);tiny(width-margin*.5,y,Math.PI*.5);});
      }
    }
    if(footer>0){
      // A print-like footer has its own protected composition region. Fit
      // text by actual font measurement, never horizontal squeezing or
      // overlapping side ornamentation. This same typography is drawn into
      // the JPEG, including in portrait and extremely wide strips.
      const bottom=height-margin, top=bottom-footer;
      const innerLeft=margin*1.16,innerRight=width-innerLeft;
      const innerWidth=innerRight-innerLeft;
      const yTitle=top+footer*.40,ySub=top+footer*.77;
      const isPrint=['deco','lines','postage','notebook','porcelain','lace'].includes(motif);
      const isRomance=['hearts','bows','petals','daisies','lace'].includes(motif);
      const isNight=['stars','moon','neon'].includes(motif);
      const isOrganic=['leaves','clouds','waves','sun'].includes(motif);
      const isGraphic=['confetti','diamonds'].includes(motif);
      const sideRoom=innerWidth>footer*3.1?Math.min(innerWidth*.16,footer*.68):innerWidth*.075;
      const contentWidth=Math.max(1,innerWidth-sideRoom*2);
      const cx=width/2;
      const drawText=(text:string,y:number,pixels:number,weight:string,family:string,limit:number)=>{
        let size=Math.max(1,pixels);
        ctx.font=`${weight} ${size}px ${family}`;
        // Some non-browser test and thumbnail canvases have no measurement
        // API. A conservative fallback preserves fitting in those contexts.
        const measured=typeof ctx.measureText==='function'?ctx.measureText(text).width:text.length*size*.65;
        if(measured>limit){size*=limit/measured;ctx.font=`${weight} ${size}px ${family}`;}
        ctx.fillText(text,cx,y);
      };
      const block=(x:number,y:number,w:number,h:number,alpha:number,color:string)=>{
        if(w<=0||h<=0)return;
        ctx.globalAlpha=alpha;ctx.fillStyle=color;ctx.fillRect(x,y,w,h);ctx.globalAlpha=1;
      };
      ctx.textBaseline='middle';ctx.textAlign='center';
      ctx.globalAlpha=1;ctx.lineWidth=Math.max(.6,unit*.035);
      if(motif==='film'){
        // Contact-sheet footer, with a label plate between perforated edges.
        block(innerLeft,top+footer*.11,innerWidth,footer*.76,.17,b);
        ctx.strokeStyle=a;
        line(innerLeft,top+footer*.11,innerRight,top+footer*.11);
        line(innerLeft,bottom-footer*.13,innerRight,bottom-footer*.13);
        const tick=Math.max(.8,footer*.015);
        const span=Math.min(sideRoom*.55,footer*.34);
        for(let i=0;i<5;i++){
          const dx=innerLeft+sideRoom*.22+span*i/5;
          block(dx,top+footer*.24,tick,footer*.16,.85,a);
          block(width-dx-tick,top+footer*.61,tick,footer*.16,.85,a);
        }
      }else if(isNight){
        // A miniature constellation and fine luminous rule; no blur or
        // shadow filter touching the photography.
        block(innerLeft,top+footer*.13,innerWidth,footer*.73,.10,b);
        ctx.strokeStyle=b;line(innerLeft+sideRoom*.2,top+footer*.12,innerRight-sideRoom*.2,top+footer*.12);
        const r=Math.min(sideRoom*.32,footer*.12);
        if(r>0){ctx.fillStyle=b;star(innerLeft+sideRoom*.50,yTitle,r);star(innerRight-sideRoom*.50,yTitle,r);ctx.fillStyle=a;
          dot(innerLeft+sideRoom*.72,ySub,r*.20);dot(innerRight-sideRoom*.72,ySub,r*.20);}
      }else if(isRomance){
        // Repeated filigree scallops only in the lower strip, with fine
        // flourishes framing the centered type on both sides.
        const scallop=Math.max(2,Math.min(footer*.23,innerWidth/8));
        ctx.strokeStyle=b;
        for(let i=0,x=innerLeft+scallop/2;x<innerRight-scallop/3&&i<36;i++,x+=scallop){
          ctx.beginPath();ctx.arc(x,bottom-footer*.03,scallop*.40,Math.PI,0);ctx.stroke();
        }
        if(sideRoom>unit*1.45){mark(innerLeft+sideRoom*.50,yTitle,-.23);mark(innerRight-sideRoom*.50,yTitle,.23);}
      }else if(isOrganic){
        ctx.strokeStyle=b;
        const cy=top+footer*.09,amp=footer*.065;
        ctx.beginPath();ctx.moveTo(innerLeft,cy);ctx.bezierCurveTo(innerLeft+innerWidth*.22,cy+amp,innerLeft+innerWidth*.28,cy-amp,cx,cy);
        ctx.bezierCurveTo(innerRight-innerWidth*.28,cy+amp,innerRight-innerWidth*.22,cy-amp,innerRight,cy);ctx.stroke();
        block(innerLeft,bottom-footer*.11,innerWidth,footer*.06,.26,b);
        if(sideRoom>unit*1.45){mark(innerLeft+sideRoom*.50,yTitle,-.38);mark(innerRight-sideRoom*.50,yTitle,.38);}
      }else if(isGraphic){
        // Graphic design family: inset color blocks of different sizes,
        // balanced with the negative space surrounding the title.
        const bar=Math.min(sideRoom*.50,footer*.24);
        block(innerLeft,top+footer*.14,bar,footer*.70,.75,b);
        block(innerLeft+bar*1.25,top+footer*.14,bar*.46,footer*.32,.7,a);
        block(innerRight-bar,top+footer*.14,bar,footer*.70,.75,b);
        block(innerRight-bar*1.70,top+footer*.52,bar*.46,footer*.32,.7,a);
        ctx.strokeStyle=b;line(innerLeft+sideRoom,top+footer*.10,innerRight-sideRoom,top+footer*.10);
      }else{
        // Editorial, art deco, postcard, notebook and porcelain use
        // fine double printing rules instead of generic corner stickers.
        ctx.strokeStyle=b;line(innerLeft,top+footer*.13,innerRight,top+footer*.13);
        ctx.strokeStyle=a;
        line(innerLeft,bottom-footer*.10,innerRight,bottom-footer*.10);
        if(motif==='deco'||motif==='porcelain')line(innerLeft,bottom-footer*.16,innerRight,bottom-footer*.16);
        if(sideRoom>unit*1.45){
          mark(innerLeft+sideRoom*.50,yTitle,0);mark(innerRight-sideRoom*.50,yTitle,Math.PI);
        }
      }
      const subtitle=motif==='film'?'BUYOBOOTH  /  CONTACT PRINT':
        isNight?'MEMORIES  /  AFTERGLOW':isRomance?'A LITTLE KEEPSAKE':
        isOrganic?'MOMENTS IN BLOOM':isGraphic?'INSTANT  /  MEMORY':
        motif==='postage'?'BUYOBOOTH  /  POSTCARD':motif==='notebook'?'PHOTO JOURNAL': 'BUYOBOOTH  /  STUDIO PRINT';
      const textFamily=isPrint||isRomance?'Georgia, serif':'system-ui, sans-serif';
      const showSubtitle=footer>=24&&innerWidth>=70;
      ctx.fillStyle=a;
      drawText(style.caption,showSubtitle?yTitle:top+footer*.47,Math.min(footer*(showSubtitle?.40:.51),width*.10),
        isPrint?'600':isRomance?'bold':'700',textFamily,contentWidth*.92);
      if(showSubtitle){
        ctx.fillStyle=a;
        drawText(subtitle,ySub,Math.min(footer*.19,width*.038),'500','system-ui, sans-serif',contentWidth*.88);
      }
    }
  } finally { ctx.restore(); }
}
