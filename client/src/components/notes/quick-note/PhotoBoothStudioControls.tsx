import React, { useEffect, useId, useRef, useState } from 'react';
import { SFBoltFill, SFBoltSlash, SFCheckmark, SFCircleLefthalfFilled, SFClock, SFSquareGrid3x3 } from '@/components/ui/AppleIcon';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { cn } from '@/lib/utils';
import { useAppleTabSpring } from '@/lib/motion';
import { useHorizontalRail } from './horizontalRail';
import { BOOTH_COUNTDOWN_CHOICES, boothLayout, type BoothCountdown } from './photoBooth';
import { BOOTH_LAYOUTS, BOOTH_FRAMES_STYLES, BOOTH_FILMS, BOOTH_FILM_FAMILIES, gradeBoothPalette, getBoothFilmDescription, drawBoothFrame, getBoothLayout, type BoothDesign, type BoothFrameStyle, type BoothFilm, type BoothLayoutId } from './photoBoothDesign';

type StudioTab = 'layout' | 'frame' | 'film';
const TABS = [
  { id: 'layout', label: 'Bố cục', icon: <SFSquareGrid3x3 size={14} /> },
  { id: 'frame', label: 'Khung', icon: <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="15" rx="3" stroke="currentColor" strokeWidth="1.6"/><rect x="6" y="6" width="8" height="8" rx="1.2" stroke="currentColor" strokeWidth="1.3"/></svg> },
  { id: 'film', label: 'Màu phim', icon: <SFCircleLefthalfFilled size={14} /> },
] as const;

const cardStyle = `booth-choice relative flex flex-col items-center justify-center gap-1 w-[92px] shrink-0 rounded-[13px] px-1.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] focus-visible:ring-inset disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color,border-color,transform,opacity] duration-hover ease-spring border [@media(max-height:560px)]:flex-row
  @min-[194px]/boothrail:w-[calc((100cqw-18px)/2+0.15px)] @min-[300px]/boothrail:w-[calc((100cqw-24px)/3+0.15px)]
  @min-[400px]/boothrail:w-[calc((100cqw-30px)/4+0.15px)] @min-[500px]/boothrail:w-[calc((100cqw-36px)/5+0.15px)]
  @min-[600px]/boothrail:w-[calc((100cqw-42px)/6+0.15px)] @min-[700px]/boothrail:w-[calc((100cqw-48px)/7+0.15px)]
  @min-[800px]/boothrail:w-[calc((100cqw-54px)/8+0.15px)] @min-[900px]/boothrail:w-[calc((100cqw-60px)/9+0.15px)]
  @min-[1000px]/boothrail:w-[calc((100cqw-66px)/10+0.15px)] @max-[194px]/boothrail:w-[calc(100cqw-12px)]`;
const cardLabel = 'font-semibold leading-[1.17] text-[11.5px] text-center [@media(max-height:560px)]:text-left whitespace-normal';
const artStyle = 'shrink-0 w-[66px] h-[38px] [@media(max-height:560px)]:w-[38px] [@media(max-height:560px)]:h-[33px] flex items-center justify-center relative';

/** The exact export geometry, not a guessed uniform CSS grid. */
const LayoutThumbnail=React.memo(function LayoutThumbnail({ id }: {id: BoothLayoutId}) {
  const {count}=getBoothLayout(id);
  const geometry=boothLayout(Array.from({length:count},()=>({width:320,height:240})),{layout:id,frame:'classic',film:'natural'},{maxEdge:144,maxPixels:20736});
  return <span className={artStyle} aria-hidden="true">
    <svg viewBox={`0 0 ${geometry.width} ${geometry.height}`} className="h-full max-w-full" fill="none">
      <rect x=".7" y=".7" width={geometry.width-1.4} height={geometry.height-1.4} rx="3" stroke="currentColor" strokeWidth="1.4"/>
      {geometry.cells.map((cell,i)=><rect key={i} x={cell.left} y={cell.top} width={cell.width} height={cell.height} rx="1.1" fill="currentColor" opacity=".66"/>)}
    </svg>
  </span>;
});

/** The actual vector frame renderer, at a tiny fixed budget, with neutral
 * synthetic photo placeholders. No camera image, data URL or external asset. */
const FrameThumbnail=React.memo(function FrameThumbnail({ frame, layoutId }: {frame: BoothFrameStyle;layoutId:BoothLayoutId}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current;if(!canvas)return;
    const {count}=getBoothLayout(layoutId);
    const layout=boothLayout(Array.from({length:count},()=>({width:320,height:240})),{layout:layoutId,frame:frame.id,film:'natural'},{maxEdge:144,maxPixels:20736});
    // Tall strips otherwise become a 15px-wide sliver in a horizontal
    // choice rail. Show the exact miniature plus a magnified footer detail
    // on a matching paper swatch. Preview/export still render the full layout.
    const tall=layout.height>layout.width*1.28;
    const sample=tall?document.createElement('canvas'):canvas;
    sample.width=layout.width;sample.height=layout.height;
    const ctx=sample.getContext('2d');if(!ctx)return;
    drawBoothFrame(ctx,frame,layout.width,layout.height,layout.inset,layout.footer);
    for(const cell of layout.cells){
      // Preserve the original 4:3 synthetic image inside asymmetric cells.
      const ratio=Math.min(cell.width/4,cell.height/3),w=4*ratio,h=3*ratio;
      const x=cell.left+(cell.width-w)/2,y=cell.top+(cell.height-h)/2;
      ctx.fillStyle='#baced5';ctx.fillRect(x,y,w,h);
      ctx.fillStyle='#edcc93';ctx.beginPath();ctx.arc(x+w*.72,y+h*.26,Math.min(w,h)*.085,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#6b9290';ctx.beginPath();ctx.moveTo(x,y+h*.72);ctx.lineTo(x+w*.34,y+h*.28);ctx.lineTo(x+w*.61,y+h*.66);ctx.lineTo(x+w*.80,y+h*.43);ctx.lineTo(x+w,y+h*.77);ctx.lineTo(x+w,y+h);ctx.lineTo(x,y+h);ctx.closePath();ctx.fill();
      ctx.fillStyle='#466b69';ctx.beginPath();ctx.moveTo(x,y+h*.87);ctx.lineTo(x+w*.29,y+h*.69);ctx.lineTo(x+w*.58,y+h*.92);ctx.lineTo(x+w,y+h*.70);ctx.lineTo(x+w,y+h);ctx.lineTo(x,y+h);ctx.closePath();ctx.fill();
    }
    if(tall){
      canvas.width=132;canvas.height=84;
      const proof=canvas.getContext('2d');
      if(proof){
        proof.fillStyle=frame.background;proof.fillRect(0,0,canvas.width,canvas.height);
        const h=76,w=layout.width/layout.height*h,left=(55-w)/2;
        proof.imageSmoothingEnabled=true;proof.imageSmoothingQuality='high';
        proof.strokeStyle=frame.accent2;proof.lineWidth=1;
        proof.strokeRect(left-1,3,w+2,h+2);
        proof.drawImage(sample,left,4,w,h);
        // An actual crop, not a guessed alternative design.
        const detailH=Math.min(layout.height,Math.max(1,layout.footer+layout.inset*3,Math.floor(layout.width*.54)));
        const scale=Math.min(70/layout.width,38/detailH),dw=layout.width*scale,dh=detailH*scale,dx=58+(70-dw)/2;
        const sy=layout.height-detailH;
        proof.drawImage(sample,0,sy,layout.width,detailH,dx,(84-dh)/2,dw,dh);
        proof.strokeStyle=frame.accent2;
        proof.strokeRect(dx-.5,(84-dh)/2-.5,dw+1,dh+1);
        // Accent palette chips convey paper and ink color without any
        // hidden filter or extra photo decode.
        proof.fillStyle=frame.accent;proof.fillRect(58,63,32,5);
        proof.fillStyle=frame.accent2;proof.fillRect(96,63,32,5);
      }
      sample.width=sample.height=0;
    }
    return()=>{canvas.width=0;canvas.height=0;};
  },[frame,layoutId]);
  return <span className={artStyle} aria-hidden="true">
    <canvas ref={ref} className="block max-w-full max-h-full rounded-[3px] object-contain" style={{backgroundColor:frame.background}}/>
  </span>;
});

/** Same synthetic palette across all looks: warm skin, neutral cloth,
 * cool sky, foliage, shadow and white. Transform the actual swatches with
 * the export/review grade rather than CSS approximation on 34 DOM layers.
 * No camera image or external assets; module cache is only a few KB. */
const SAMPLE_COLORS=[
  '#b9dbe9','#e7ebec','#fed293','#608b75','#38655f','#b48d5f',
  '#cc6c46','#786a66','#f2d2b1','#ca9873','#805740','#4c3f39','#e7e1d5','#737f94',
] as const;
const filmPalettes=new Map<BoothFilm['id'],string[]>();
function paletteFor(id:BoothFilm['id']){
  let result=filmPalettes.get(id);
  if(!result){result=gradeBoothPalette(SAMPLE_COLORS,id);filmPalettes.set(id,result);}
  return result;
}
export const FilmThumbnail=React.memo(function FilmThumbnail({ film, className }: {film: BoothFilm;className?:string}) {
  const [sky,cloud,sun,leaf,shadow,sand,red,neutral,skinLight,skinMid,skinDark,hair,cloth,coat]=paletteFor(film.id);
  return <span className={cn(artStyle,className)} aria-hidden="true">
    <svg viewBox="0 0 66 42" className="h-full max-w-full rounded-[5px]" focusable="false">
      <rect width="66" height="42" fill={sky}/>
      <circle cx="48" cy="10" r="6.5" fill={sun}/>
      <path d="M28 7c3-3 6-2 8 0c4-1 6 0 8 3H26c0-1 1-2 2-3Z" fill={cloud}/>
      <path d="M0 27L23 13L38 29L52 20L66 32V42H0Z" fill={leaf}/>
      <path d="M0 36L21 25L36 36L53 28L66 36V42H0Z" fill={shadow}/>
      <path d="M34 42L54 33L66 37V42Z" fill={sand}/>
      <rect x="51" y="30" width="7" height="10" rx="2" fill={red}/>
      <circle cx="54.5" cy="30" r="4.5" fill={neutral}/>
      {/* Symbolic portrait silhouette, identical geometry across film looks. */}
      <path d="M3 42V37c1-6 6-8 13-9h8c7 1 12 4 13 14Z" fill={coat}/>
      <path d="M14 27h12l2 6-8 6-8-6Z" fill={cloth}/>
      <path d="M17 24h7v7l-4 3-4-3Z" fill={skinDark}/>
      <ellipse cx="20" cy="17" rx="11" ry="13" fill={hair}/>
      <ellipse cx="20" cy="18" rx="8.7" ry="10.6" fill={skinMid}/>
      <path d="M14 12c1-3 6-4 9-2l-1 4-3 7-5 1c-3-3-3-6 0-10Z" fill={skinLight}/>
      <path d="M10 14C10 5 18 3 24 6l6 8c-5-1-11-4-13-6-1 4-4 5-7 6Z" fill={hair}/>
      <path d="M16 18h1m6 0h1m-6 6q2 1 4 0" stroke={skinDark} strokeWidth="1.1" strokeLinecap="round" fill="none"/>
    </svg>
  </span>;
});

interface ChoiceProps {
  label: string;
  accessibleLabel: string;
  selected: boolean;
  disabled: boolean;
  light: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}
function Choice({label,accessibleLabel,selected,disabled,light,onClick,title,children}:ChoiceProps) {
  return <button type="button" aria-label={accessibleLabel} aria-pressed={selected} disabled={disabled} title={title??accessibleLabel}
    onClick={onClick}
    className={cn(cardStyle,selected
      ? light?'bg-[#e7f1ff] border-[#d9e8fa] text-[#0066cc]':'bg-[#0a84ff]/14 border-[#0a84ff]/35 text-[#c8e3ff]'
      : light?'bg-[#f4f4f6] border-transparent text-[#414147] hover:bg-[#eaeaec]':'bg-white/[.065] border-white/[.035] text-white/85 hover:bg-white/[.11]')}>
    {children}
    <span className={cardLabel}>{label}</span>
    <span aria-hidden="true" className={cn('absolute top-1 right-1 w-[13px] h-[13px] rounded-full bg-[#0a84ff] text-white flex items-center justify-center pointer-events-none transition-[opacity,transform] duration-micro ease-spring', selected?'opacity-100 scale-100':'opacity-0 scale-75')}>
      <SFCheckmark size={8}/>
    </span>
  </button>;
}

/** Navigation stays outside the content viewport; fades live in the reserved
 * gutters, so neither selected artwork nor focus rings are covered. */
export function HorizontalChoiceRail({label,selectionKey,children,light,compact=false}:{
  label:string;selectionKey:string;children:React.ReactNode;light:boolean;compact?:boolean;
}) {
  const viewportId=useId();
  const {railRef,contentRef,edges,move}=useHorizontalRail(selectionKey);
  const arrow=(direction:-1|1)=>{
    const enabled=direction<0?edges.before:edges.after;
    return <button type="button" aria-label={`Cuộn ${direction<0?'trái':'phải'}: ${label}`} aria-controls={viewportId}
      disabled={!enabled} tabIndex={enabled?0:-1} onClick={()=>move(direction)} title={direction<0?'Xem thêm về bên trái':'Xem thêm về bên phải'}
      className={cn('relative z-10 self-center shrink-0 w-7 h-9 rounded-full flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] transition-[background-color,color,opacity,transform] duration-hover ease-spring disabled:opacity-30 disabled:cursor-default',
        compact?'h-8':'[@media(pointer:coarse)]:h-11',
        light?'bg-[#edf0f5] text-[#39465a] hover:bg-[#dfe5ee]':'bg-[#303037] text-[#e4e4e8] hover:bg-[#42424b]',
        !edges.overflow&&'invisible')}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d={direction<0?'M7.5 2.5 4 6l3.5 3.5':'M4.5 2.5 8 6l-3.5 3.5'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </button>;
  };
  return <div data-booth-rail-shell className={cn("relative grid grid-cols-[28px_minmax(0,1fr)_28px] items-center gap-1 min-w-0",!compact&&"photo-booth-rail-enter")}>
    {arrow(-1)}
    <div className="relative min-w-0">
      <div ref={railRef} id={viewportId} role="group" aria-label={label} data-booth-horizontal-rail
        className="@container/boothrail relative min-w-0 w-full overflow-x-auto overscroll-x-auto scrollbar-none touch-pan-x select-none">
        <div ref={contentRef} data-booth-rail-content
          className={cn('relative flex justify-center items-stretch min-w-full w-max gap-1.5 px-1.5 py-1',compact?'gap-1 pb-1.5':'pb-1.5')}>
          {children}
        </div>
      </div>
      <span aria-hidden="true" className={cn('pointer-events-none absolute top-1 bottom-1 -left-1 w-1 transition-opacity duration-hover rounded-full',light?'bg-gradient-to-r from-[#dce2ed] to-transparent':'bg-gradient-to-r from-[#44444c] to-transparent',edges.before?'opacity-100':'opacity-0')}/>
      <span aria-hidden="true" className={cn('pointer-events-none absolute top-1 bottom-1 -right-1 w-1 transition-opacity duration-hover rounded-full',light?'bg-gradient-to-l from-[#dce2ed] to-transparent':'bg-gradient-to-l from-[#44444c] to-transparent',edges.after?'opacity-100':'opacity-0')}/>
    </div>
    {arrow(1)}
  </div>;
}

function CountdownGroup({countdown,onCountdown,disabled,light}:{
  countdown:BoothCountdown;onCountdown:(value:BoothCountdown)=>void;disabled:boolean;light:boolean;
}) {
  const trackRef=useRef<HTMLDivElement>(null),pillRef=useRef<HTMLDivElement>(null);
  useAppleTabSpring(trackRef,pillRef,String(countdown));
  return <div className="min-w-0 overflow-x-auto scrollbar-none">
    <div ref={trackRef} role="group" data-single-pill aria-label="Thời gian đếm ngược BuyoBooth"
      className={cn('relative flex items-center gap-0.5 w-max rounded-pill p-[2px]',light?'bg-[#f0f0f2]':'bg-white/[.075]')}>
      <span className={cn('h-8 pl-2 pr-1 hidden @min-[400px]:flex items-center shrink-0',light?'text-[#636366]':'text-white/65')} aria-hidden="true"><SFClock size={15}/></span>
      <div ref={pillRef} aria-hidden="true" className={cn('absolute inset-y-[2px] left-0 rounded-pill pointer-events-none opacity-0 transition-opacity duration-micro ease-spring',light?'bg-[#ffffff] shadow-sm':'bg-[#4a4a4e] shadow-sm')}/>
      {BOOTH_COUNTDOWN_CHOICES.map(seconds=><button key={seconds} type="button" data-tab-id={String(seconds)} aria-label={`${seconds} giây đếm ngược`} aria-pressed={countdown===seconds} disabled={disabled}
        onClick={()=>onCountdown(seconds)} className={cn('relative z-10 shrink-0 min-w-[32px] @min-[400px]:min-w-[35px] min-h-[44px] @min-[400px]:min-h-[32px] px-1.5 rounded-full text-[11px] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#409cff] disabled:opacity-40 transition-[background-color,color,transform] duration-hover ease-spring',
          countdown===seconds?light?'text-[#0066cc]':'text-white':light?'text-[#49494e] hover:text-[#1d1d1f]':'text-[#b5b5bc] hover:text-white')}>{seconds}s</button>)}
    </div>
  </div>;
}

export const PhotoBoothStudioControls = React.memo(function PhotoBoothStudioControls({
  design, onChange, disabled, capturedCount, lockedCount, partialCount, light, updating, countdown, onCountdown, autoFlash, onAutoFlash, flashLabel,
}: {design:BoothDesign;onChange:(design:BoothDesign)=>void;disabled:boolean;capturedCount?:number;lockedCount?:number;partialCount?:number;light:boolean;updating:boolean;countdown:BoothCountdown;onCountdown:(value:BoothCountdown)=>void;autoFlash:boolean;onAutoFlash:(value:boolean)=>void;flashLabel:string}) {
  const [tab,setTab]=useState<StudioTab>('layout');
  const [filmFamily,setFilmFamily]=useState<typeof BOOTH_FILM_FAMILIES[number]['id']>('all');
  const layout=getBoothLayout(design.layout);
  const flashSupported=flashLabel!=='Flash không hỗ trợ';
  const countConstraint=lockedCount||capturedCount;
  const visibleLayouts=countConstraint?BOOTH_LAYOUTS.filter(item=>item.count===countConstraint):BOOTH_LAYOUTS;
  const status=updating?'Đang xử lý…':partialCount&&lockedCount?`${partialCount}/${lockedCount} ảnh đã chụp`:capturedCount?`${capturedCount} ảnh đã chụp`:`Xem trực tiếp · ${layout.count} ảnh`;
  return (
    <section aria-label="Tùy chỉnh BuyoBooth" data-photo-booth-controls
      className={cn('@container shrink-0 relative border-t px-[max(.75rem,env(safe-area-inset-left))] pr-[max(.75rem,env(safe-area-inset-right))] pt-2 pb-1.5 transition-colors duration-hover [@media(max-height:560px)]:pt-1 [@media(max-height:560px)]:pb-0.5',
        light?'bg-[#ffffff] text-[#1d1d1f] border-black/[.06]':'bg-[#141416] text-white border-white/[.07]')}>
      <div className="w-full max-w-[68rem] mx-auto min-w-0">
        <div className="booth-editor-heading min-w-0 pb-1.5">
        <div className="flex items-center justify-center min-w-0">
          <SegmentedNavigation items={TABS} activeId={tab} label="Loại chỉnh sửa" onChange={id=>setTab(id as StudioTab)}
            fullWidth forceDark={!light} forceLight={light} disabled={disabled}
            className="min-w-0 @min-[400px]:max-w-[340px] h-[50px] @min-[400px]:h-[38px] [&_[role=tab]]:h-[44px] @min-[400px]:[&_[role=tab]]:h-[32px] [&_[role=tab]]:px-1.5 [&_[role=tab]]:gap-1" />
          </div>
        <div className="booth-editor-context" data-booth-film={tab==='film'} data-booth-light={light}>
        {tab==='film'?<HorizontalChoiceRail label="Nhóm màu phim" selectionKey={filmFamily} light={light} compact>
          {BOOTH_FILM_FAMILIES.map(family=><button type="button" key={family.id} disabled={disabled}
            onClick={()=>setFilmFamily(family.id)} aria-pressed={filmFamily===family.id}
            className={cn('shrink-0 rounded-full px-2.5 min-h-[30px] text-[10.5px] font-semibold transition-[background-color,color,transform] duration-hover ease-spring active:scale-95 focus-visible:ring-2 focus-visible:ring-[#0a84ff] disabled:opacity-40',
              filmFamily===family.id?light?'bg-[#e3efff] text-[#0066cc]':'bg-white/[.17] text-white':light?'bg-[#f4f4f6] text-[#55555a]':'bg-white/[.06] text-white/65')}>{family.label}</button>)}
        </HorizontalChoiceRail>:<div className={cn('booth-editor-summary',light?'text-[#55555a]':'text-white/70')} role="status">
          <span>{status}</span>{tab==='layout'&&Boolean(countConstraint)&&<><span aria-hidden="true"> · </span><span>Chụp lại để đổi số ảnh</span></>}
        </div>}
        {tab==='film'&&<span className="sr-only" role="status">{status}</span>}
        </div>
        </div>
        <HorizontalChoiceRail key={tab} label={tab==='layout'?'Kiểu bố cục':tab==='frame'?'Bộ khung ảnh':'Bộ lọc màu phim'} light={light}
          selectionKey={tab==='layout'?design.layout:tab==='frame'?design.frame:`${filmFamily}:${design.film}`}>
          {tab==='layout'&&visibleLayouts.map(item=><Choice key={item.id} accessibleLabel={item.label} label={item.label} selected={design.layout===item.id}
            light={light} disabled={disabled} onClick={()=>onChange({...design,layout:item.id})}
            title={item.label}>
            <LayoutThumbnail id={item.id}/>
          </Choice>)}
          {tab==='frame'&&BOOTH_FRAMES_STYLES.map(item=><Choice key={item.id} accessibleLabel={`Khung ${item.label}`} label={item.label} selected={design.frame===item.id}
            light={light} disabled={disabled} onClick={()=>onChange({...design,frame:item.id})}><FrameThumbnail frame={item} layoutId={design.layout}/></Choice>)}
          {tab==='film'&&BOOTH_FILMS.filter(item=>filmFamily==='all'||item.family===filmFamily||item.id==='natural'||item.id===design.film).map(item=><Choice key={item.id} accessibleLabel={`Màu phim ${item.label}`} label={item.label} selected={design.film===item.id}
            light={light} disabled={disabled} title={`${item.label}: ${getBoothFilmDescription(item.id)}`} onClick={()=>onChange({...design,film:item.id})}><FilmThumbnail film={item}/></Choice>)}
        </HorizontalChoiceRail>
        {capturedCount&&!partialCount?<div className={cn('@min-[650px]:hidden text-[11px] text-center h-4 font-medium',light?'text-black/55':'text-white/65')} aria-hidden="true">{status}</div>:
          <div className="relative flex min-w-0 items-center justify-center gap-1.5 @min-[400px]:gap-3">
            <CountdownGroup countdown={countdown} onCountdown={onCountdown} disabled={disabled} light={light}/>
            <button type="button" disabled={disabled} aria-label="Flash tự động BuyoBooth" aria-pressed={autoFlash} aria-description={flashLabel} title={flashLabel} onClick={()=>onAutoFlash(!autoFlash)}
              className={cn('flex shrink-0 items-center justify-center gap-1 rounded-full min-h-[44px] @min-[400px]:min-h-[36px] px-2.5 text-[11px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#409cff] disabled:opacity-40 transition-[background-color,color,transform] duration-hover ease-spring',
                autoFlash&&flashSupported?'bg-[#ffcc00] text-[#302300] hover:bg-[#ffdb4d]':light?'bg-[#f0f0f2] text-[#49494e]':'bg-[#35353d] text-[#e7e7ec]')}>
              {autoFlash&&flashSupported?<SFBoltFill size={14}/>:<SFBoltSlash size={14}/>}
              <span>Flash <span className="font-medium">{!flashSupported?'':!autoFlash?'tắt':'auto'}</span></span>
            </button>
          </div>}
        {Boolean(partialCount)&&<div className={cn('@min-[650px]:hidden text-[11px] text-center h-4 font-medium', light?'text-black/55':'text-white/65')} aria-hidden="true">{status}</div>}
      </div>
    </section>
  );
});
