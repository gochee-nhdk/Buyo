import React, { useLayoutEffect, useRef, useState } from 'react';
import { SFBoltFill, SFBoltSlash, SFCheckmark, SFCircleLefthalfFilled, SFClock, SFSquareGrid3x3 } from '@/components/ui/AppleIcon';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { cn } from '@/lib/utils';
import { useAppleTabSpring } from '@/lib/motion';
import { BOOTH_COUNTDOWN_CHOICES, type BoothCountdown } from './photoBooth';
import { BOOTH_LAYOUTS, BOOTH_FRAMES_STYLES, BOOTH_FILMS, boothFilmCss, getBoothLayout, type BoothDesign, type BoothFrameStyle, type BoothFilm, type BoothLayoutId } from './photoBoothDesign';

type StudioTab = 'layout' | 'frame' | 'film';
const TABS = [
  { id: 'layout', label: 'Bố cục', icon: <SFSquareGrid3x3 size={14} /> },
  { id: 'frame', label: 'Khung', icon: <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="15" rx="3" stroke="currentColor" strokeWidth="1.6"/><rect x="6" y="6" width="8" height="8" rx="1.2" stroke="currentColor" strokeWidth="1.3"/></svg> },
  { id: 'film', label: 'Màu phim', icon: <SFCircleLefthalfFilled size={14} /> },
] as const;

const cardStyle = 'relative flex flex-col items-center justify-center gap-1 w-[92px] shrink-0 min-h-[74px] rounded-[13px] px-1.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] focus-visible:ring-inset disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color,border-color,transform,opacity] duration-hover ease-spring border [@media(max-height:560px)]:min-h-[52px] [@media(max-height:560px)]:flex-row [@media(max-height:560px)]:w-[110px]';
const cardLabel = 'font-semibold leading-[1.13] text-[11px] text-center [@media(max-height:560px)]:text-left whitespace-nowrap [@media(max-height:560px)]:whitespace-normal';
const artStyle = 'shrink-0 w-[66px] h-[42px] [@media(max-height:560px)]:w-[38px] [@media(max-height:560px)]:h-[33px] flex items-center justify-center relative';

/** A layout schematic with exact row/column count and natural tile proportions. */
function LayoutThumbnail({ id }: {id: BoothLayoutId}) {
  const {rows,columns,count}=getBoothLayout(id);
  const aspect=(columns*4)/(rows*3);
  return <span className={artStyle} aria-hidden="true">
    <span className="grid p-[2px] gap-[2px] rounded-[3px] border border-current overflow-hidden"
      style={{gridTemplateColumns:`repeat(${columns},1fr)`,width:`min(100%, ${aspect*30}px)`,aspectRatio:aspect}}>
      {Array.from({length:count},(_,index)=><span key={index} className="min-w-0 min-h-0 rounded-[1px] bg-current opacity-65"/>)}
    </span>
  </span>;
}

/** Frame card mirrors the design's palette and motif without drawing the user's images. */
function FrameThumbnail({ frame }: {frame: BoothFrameStyle}) {
  const motif=frame.motif;
  return <span className={artStyle} aria-hidden="true">
    <svg viewBox="0 0 64 44" className="h-full max-w-full" fill="none">
      <rect x="3" y="1" width="58" height="42" rx="3" fill={frame.background} stroke={frame.accent2}/>
      {[0,1,2,3].map(i=><g key={i} transform={`translate(${12+(i%2)*20} ${7+Math.floor(i/2)*14})`}>
        <rect width="19" height="12" rx="1" fill={frame.accent} opacity=".74"/>
        <path d="M0 12L6 5L11 9L15 5L19 12Z" fill={frame.accent2} opacity=".9"/>
        <circle cx="13" cy="3" r="1.5" fill={frame.background}/>
      </g>)}
      {motif==='hearts'&&[7,57].map(x=><path key={x} d={`M${x} 36c-5-3-4-6 0-4 4-2 5 1 0 4Z`} fill={frame.accent}/>)}
      {motif==='film'&&[7,55].map(x=><g key={x}>{[8,15,22,29,36].map(y=><rect key={y} x={x} y={y} width="3" height="3" rx=".5" fill={frame.accent2}/>)}</g>)}
      {motif==='stars'&&[8,56].map(x=><path key={x} d={`M${x} 5l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2Z`} fill={frame.accent2}/>)}
      {motif==='leaves'&&[8,56].map(x=><ellipse key={x} cx={x} cy="36" rx="2" ry="4" transform={`rotate(36 ${x} 36)`} fill={frame.accent2}/>)}
      {motif==='waves'&&<path d="M6 37Q10 33 14 37T22 37T30 37T38 37T46 37T54 37" stroke={frame.accent} strokeWidth="1.4"/>}
      {motif==='confetti'&&[7,56].map(x=><g key={x} transform={`translate(${x} 8)`}><rect width="3" height="5" transform="rotate(25)" fill={frame.accent}/><circle cx="0" cy="27" r="2" fill={frame.accent2}/></g>)}
      {motif==='lines'&&<path d="M7 37H57M14 39H50" stroke={frame.accent2}/>}
      {motif!=='none'&&<path d="M24 38H40" stroke={frame.accent} strokeWidth="1.2" strokeLinecap="round"/>}
    </svg>
  </span>;
}

/** Always the same original vector color sample, filtered by the actual
 * capture filter. Color changes are comparable, with no camera or assets. */
export function FilmThumbnail({ film, className }: {film: BoothFilm;className?:string}) {
  return <span className={cn(artStyle,className)} aria-hidden="true">
    <svg viewBox="0 0 66 42" className="h-full max-w-full rounded-[5px]" style={{filter:boothFilmCss(film.id)}}>
      <rect width="66" height="42" fill="#c5ddec"/>
      <circle cx="46" cy="11" r="7" fill="#ffce73"/>
      <path d="M0 26L20 8L34 26L47 18L66 32V42H0Z" fill="#6c9b8a"/>
      <path d="M0 30L17 23L31 32L49 27L66 36V42H0Z" fill="#38665e"/>
      <path d="M0 38L22 31L43 40L66 33V42H0Z" fill="#d6a16d"/>
      <path d="M9 42V20M5 27H13M7 24H11" stroke="#854c49" strokeWidth="2.6" strokeLinecap="round"/>
      <circle cx="54" cy="33" r="5" fill="#b64e58"/>
    </svg>
  </span>;
}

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
      ? light?'bg-[#e7f1ff] border-[#d9e8fa] text-[#0066cc]':'bg-[#0a84ff]/14 border-white/[.06] text-[#c8e3ff]'
      : light?'bg-[#f4f4f6] border-transparent text-[#414147] hover:bg-[#eaeaec]':'bg-white/[.065] border-white/[.035] text-white/85 hover:bg-white/[.11]')}>
    {children}
    <span className={cardLabel}>{label}</span>
    <span aria-hidden="true" className={cn('absolute top-1 right-1 w-[13px] h-[13px] rounded-full bg-[#0a84ff] text-white flex items-center justify-center pointer-events-none transition-[opacity,transform] duration-micro ease-spring', selected?'opacity-100 scale-100':'opacity-0 scale-75')}>
      <SFCheckmark size={8}/>
    </span>
  </button>;
}

function CountdownGroup({countdown,onCountdown,disabled,light}:{
  countdown:BoothCountdown;onCountdown:(value:BoothCountdown)=>void;disabled:boolean;light:boolean;
}) {
  const trackRef=useRef<HTMLDivElement>(null),pillRef=useRef<HTMLDivElement>(null);
  useAppleTabSpring(trackRef,pillRef,String(countdown));
  return <div className="min-w-0 overflow-x-auto scrollbar-none">
    <div ref={trackRef} role="group" aria-label="Thời gian đếm ngược BuyoBooth"
      className={cn('relative flex items-center gap-0.5 w-max rounded-pill p-[2px]',light?'bg-[#f0f0f2]':'bg-white/[.075]')}>
      <span className={cn('h-8 pl-2 pr-1 hidden @min-[400px]:flex items-center shrink-0',light?'text-[#636366]':'text-white/65')} aria-hidden="true"><SFClock size={15}/></span>
      <div ref={pillRef} aria-hidden="true" className={cn('absolute inset-y-[2px] left-0 rounded-pill pointer-events-none opacity-0 transition-opacity duration-micro ease-spring',light?'bg-white shadow-sm':'bg-[#4a4a4e] shadow-sm')}/>
      {BOOTH_COUNTDOWN_CHOICES.map(seconds=><button key={seconds} type="button" data-tab-id={String(seconds)} aria-label={`${seconds} giây đếm ngược`} aria-pressed={countdown===seconds} disabled={disabled}
        onClick={()=>onCountdown(seconds)} className={cn('relative z-10 shrink-0 min-w-[35px] min-h-[44px] @min-[400px]:min-h-[32px] px-1.5 rounded-full text-[11px] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#409cff] disabled:opacity-40 transition-[background-color,color,transform] duration-hover ease-spring',
          countdown===seconds?light?'text-[#0066cc]':'text-white':light?'text-[#49494e] hover:bg-white/60':'text-[#b5b5bc] hover:bg-white/[.08]')}>{seconds}s</button>)}
    </div>
  </div>;
}

export const PhotoBoothStudioControls = React.memo(function PhotoBoothStudioControls({
  design, onChange, disabled, capturedCount, lockedCount, partialCount, light, updating, countdown, onCountdown, autoFlash, onAutoFlash, flashLabel,
}: {design:BoothDesign;onChange:(design:BoothDesign)=>void;disabled:boolean;capturedCount?:number;lockedCount?:number;partialCount?:number;light:boolean;updating:boolean;countdown:BoothCountdown;onCountdown:(value:BoothCountdown)=>void;autoFlash:boolean;onAutoFlash:(value:boolean)=>void;flashLabel:string}) {
  const [tab,setTab]=useState<StudioTab>('layout');
  const railRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const rail=railRef.current;
    if(!rail)return;
    const revealSelected=()=>{
      const selected=rail.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      if(!selected)return;
      const left=selected.offsetLeft, right=left+selected.offsetWidth;
      // Only the horizontal rail moves. No ancestor scroll, layout loop or
      // delayed focus. Reserve one gap at the edges to preserve the focus ring.
      if(left<rail.scrollLeft+4)rail.scrollLeft=Math.max(0,left-4);
      else if(right>rail.scrollLeft+rail.clientWidth-4)rail.scrollLeft=right-rail.clientWidth+4;
    };
    revealSelected();
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(revealSelected):null;
    observer?.observe(rail);
    return()=>observer?.disconnect();
  },[tab,design.frame,design.film,design.layout]);
  const layout=getBoothLayout(design.layout);
  const flashSupported=flashLabel!=='Flash không hỗ trợ';
  const countConstraint=lockedCount||capturedCount;
  const status=updating?'Đang áp dụng…':partialCount&&lockedCount?`${partialCount}/${lockedCount} ảnh đã chụp`:capturedCount?`${capturedCount} ảnh đã chụp`:`Xem trực tiếp · ${layout.count} ảnh`;
  return (
    <section aria-label="Tùy chỉnh BuyoBooth" data-photo-booth-controls
      className={cn('@container shrink-0 relative border-t px-[max(.75rem,env(safe-area-inset-left))] pr-[max(.75rem,env(safe-area-inset-right))] pt-2 pb-1.5 transition-colors duration-hover [@media(max-height:560px)]:pt-1 [@media(max-height:560px)]:pb-0.5',
        light?'bg-white text-[#1d1d1f] border-black/[.06]':'bg-[#141416] text-white border-white/[.07]')}>
      <div className="max-w-3xl mx-auto min-w-0">
        <div className="flex items-center justify-between gap-3 min-w-0 pb-1.5">
          <SegmentedNavigation items={TABS} activeId={tab} label="Loại chỉnh sửa" onChange={id=>setTab(id as StudioTab)}
            fullWidth forceDark={!light} disabled={disabled}
            className={cn('min-w-0 @min-[400px]:max-w-[340px] h-[50px] @min-[400px]:h-[38px] [&_[role=tab]]:h-[44px] @min-[400px]:[&_[role=tab]]:h-[32px] [&_[role=tab]]:px-1.5 [&_[role=tab]]:gap-1',
              light&&'bg-[#f0f0f2] [&>div]:bg-white [&_[role=tab][aria-selected=true]]:text-[#0066cc] [&_[role=tab][aria-selected=false]]:text-[#49494e] [&_[role=tab][aria-selected=true]>span]:text-[#0066cc] [&_[role=tab][aria-selected=false]>span]:text-[#49494e]')}/>
          <span className={cn('sr-only @min-[400px]:not-sr-only text-[11px] font-medium tabular-nums shrink-0',light?'text-black/55':'text-white/60')} role="status">{status}</span>
        </div>
        <div ref={railRef} key={tab} role="group" aria-label={tab==='layout'?'Kiểu bố cục':tab==='frame'?'Bộ khung ảnh':'Bộ lọc màu phim'}
          className="photo-booth-rail-enter relative flex w-full gap-1.5 overflow-x-auto overscroll-x-contain scrollbar-none touch-pan-x select-none p-0.5 pb-1.5">
          {tab==='layout'&&BOOTH_LAYOUTS.map(item=><Choice key={item.id} accessibleLabel={item.label} label={item.label} selected={design.layout===item.id}
            light={light} disabled={disabled||Boolean(countConstraint&&countConstraint!==item.count)} onClick={()=>onChange({...design,layout:item.id})}
            title={countConstraint&&countConstraint!==item.count?'Chụp lại để chọn số ảnh khác':item.label}>
            <LayoutThumbnail id={item.id}/>
          </Choice>)}
          {tab==='frame'&&BOOTH_FRAMES_STYLES.map(item=><Choice key={item.id} accessibleLabel={`Khung ${item.label}`} label={item.label} selected={design.frame===item.id}
            light={light} disabled={disabled} onClick={()=>onChange({...design,frame:item.id})}><FrameThumbnail frame={item}/></Choice>)}
          {tab==='film'&&BOOTH_FILMS.map(item=><Choice key={item.id} accessibleLabel={`Màu phim ${item.label}`} label={item.label} selected={design.film===item.id}
            light={light} disabled={disabled} onClick={()=>onChange({...design,film:item.id})}><FilmThumbnail film={item}/></Choice>)}
        </div>
        {capturedCount&&!partialCount?<div className={cn('@min-[400px]:hidden text-[11px] text-center h-4 font-medium',light?'text-black/55':'text-white/65')} aria-hidden="true">{status}</div>:
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <CountdownGroup countdown={countdown} onCountdown={onCountdown} disabled={disabled} light={light}/>
            <button type="button" disabled={disabled} aria-label="Flash tự động BuyoBooth" aria-pressed={autoFlash} aria-description={flashLabel} title={flashLabel} onClick={()=>onAutoFlash(!autoFlash)}
              className={cn('flex shrink-0 items-center justify-center gap-1 rounded-full min-h-[44px] @min-[400px]:min-h-[36px] px-2.5 text-[11px] font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#409cff] disabled:opacity-40 transition-[background-color,color,transform] duration-hover ease-spring',
                autoFlash&&flashSupported?light?'bg-[#fff1c8] text-[#805700]':'bg-[#ffcc00]/15 text-[#ffe57c]':light?'bg-[#f0f0f2] text-[#49494e]':'bg-white/[.075] text-white/65')}>
              {autoFlash&&flashSupported?<SFBoltFill size={14}/>:<SFBoltSlash size={14}/>}
              <span>Flash <span className="font-medium">{!flashSupported?'':!autoFlash?'tắt':'auto'}</span></span>
            </button>
          </div>}
        {Boolean(partialCount)&&<div className={cn('@min-[400px]:hidden text-[11px] text-center h-4 font-medium', light?'text-black/55':'text-white/65')} aria-hidden="true">{status}</div>}
      </div>
    </section>
  );
});
