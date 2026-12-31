import React, { useLayoutEffect, useRef, useState } from 'react';
import { BOOTH_COUNTDOWN_CHOICES, type BoothCountdown } from './photoBooth';
import { BOOTH_LAYOUTS, BOOTH_FRAMES_STYLES, BOOTH_FILMS, getBoothLayout, type BoothDesign } from './photoBoothDesign';

type StudioTab = 'layout' | 'frame' | 'film';
const TABS: {id: StudioTab;label:string}[]=[{id:'layout',label:'Bố cục'},{id:'frame',label:'Khung'},{id:'film',label:'Màu phim'}];

export const PhotoBoothStudioControls = React.memo(function PhotoBoothStudioControls({
  design, onChange, disabled, capturedCount, light, updating, countdown, onCountdown, autoFlash, onAutoFlash, flashLabel,
}: {design:BoothDesign;onChange:(design:BoothDesign)=>void;disabled:boolean;capturedCount?:number;light:boolean;updating:boolean;countdown:BoothCountdown;onCountdown:(value:BoothCountdown)=>void;autoFlash:boolean;onAutoFlash:(value:boolean)=>void;flashLabel:string}) {
  const [tab,setTab]=useState<StudioTab>('layout');
  const railRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const rail=railRef.current,selected=rail?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if(!rail||!selected)return;
    const viewport=rail.getBoundingClientRect(),button=selected.getBoundingClientRect();
    // Keep the selected card discoverable when switching editing categories,
    // without scrolling the page or the viewfinder.
    if(button.left<viewport.left)rail.scrollLeft+=button.left-viewport.left-3;
    else if(button.right>viewport.right)rail.scrollLeft+=button.right-viewport.right+3;
  },[tab,design.frame,design.film,design.layout]);
  const layout=getBoothLayout(design.layout);
  const bg=light?'bg-white text-[#1d1d1f]':'bg-[#141416] text-white';
  const track=light?'bg-black/[.055]':'bg-white/[.08]';
  const neutral=light?'bg-black/[.04] hover:bg-black/[.075] text-[#414147]':'bg-white/[.07] hover:bg-white/[.12] text-white/85';
  const chosen=light?'bg-[#e2efff] text-[#0066cc]':'bg-[#0a84ff]/25 text-[#9dccff]';
  const control='min-h-[44px] rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] disabled:opacity-35 transition-[background-color,transform,opacity,color] duration-hover ease-spring active:scale-[.97]';
  return (
    <section aria-label="Tùy chỉnh Photo Booth" data-photo-booth-controls
      className={`shrink-0 relative px-[max(.75rem,env(safe-area-inset-left))] pr-[max(.75rem,env(safe-area-inset-right))] pt-1 pb-1 transition-colors duration-hover ${bg}`}>
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-2 pb-1.5">
          <div role="group" aria-label="Loại chỉnh sửa" className={`flex items-center gap-0.5 rounded-full p-0.5 ${track}`}>
            {TABS.map(item=><button type="button" key={item.id} aria-pressed={tab===item.id}
              disabled={disabled} onClick={()=>setTab(item.id)}
              className={`min-h-[44px] sm:min-h-[36px] px-3 sm:px-4 rounded-full text-[12px] sm:text-[13px] font-semibold whitespace-nowrap transition-[background-color,color,transform] duration-hover ease-spring active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#409cff] ${tab===item.id?light?'bg-white shadow-sm text-[#0071e3]':'bg-white/[.15] text-white':'text-inherit opacity-65'}`}>
              {item.label}
            </button>)}
          </div>
          <span className={`text-[11px] font-medium tabular-nums shrink-0 ${light?'text-black/60':'text-white/60'}`} role="status">
            {updating?'Đang áp dụng…':capturedCount?`${capturedCount} ảnh`:<><span className="hidden sm:inline">Xem trực tiếp · </span>{layout.count} ảnh · {countdown}s</>}
          </span>
        </div>
        {!capturedCount&&<div className="flex items-center justify-between gap-2 pb-1.5">
          <div role="group" aria-label="Thời gian đếm ngược Photo Booth" className="flex items-center gap-0.5 min-w-0 overflow-x-auto scrollbar-none">
            {BOOTH_COUNTDOWN_CHOICES.map(seconds=><button key={seconds} type="button" aria-label={`${seconds} giây đếm ngược`} aria-pressed={countdown===seconds} disabled={disabled} onClick={()=>onCountdown(seconds)} className={`shrink-0 min-w-[38px] min-h-[44px] sm:min-h-[36px] px-1.5 rounded-full text-[11px] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#409cff] ${countdown===seconds?chosen:neutral}`}>{seconds}s</button>)}
          </div>
          <button type="button" disabled={disabled} aria-label="Flash tự động Photo Booth" aria-pressed={autoFlash} title={flashLabel} onClick={()=>onAutoFlash(!autoFlash)} className={`rounded-full min-h-[36px] px-3 text-[11px] font-semibold truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#409cff] ${autoFlash?chosen:neutral}`}>{autoFlash?flashLabel:'Flash tắt'}</button>
        </div>}
        <div ref={railRef} key={tab} role="group" aria-label={tab==='layout'?'Kiểu bố cục':tab==='frame'?'Bộ khung ảnh':'Bộ lọc màu phim'}
          className="photo-booth-rail-enter flex gap-1.5 overflow-x-auto overscroll-x-contain scrollbar-none touch-pan-x select-none pt-0.5 pb-1">
          {tab==='layout'&&BOOTH_LAYOUTS.map(item=><button type="button" key={item.id} aria-label={item.label} aria-pressed={design.layout===item.id}
            title={capturedCount&&capturedCount!==item.count?'Chụp lại để chọn số ảnh khác':item.label}
            disabled={disabled||Boolean(capturedCount&&capturedCount!==item.count)} onClick={()=>onChange({...design,layout:item.id})}
            className={`${control} min-w-[76px] shrink-0 flex flex-col items-center justify-center gap-1 px-2 py-1.5 ${design.layout===item.id?chosen:neutral}`}>
            <span aria-hidden="true" className="w-8 h-7 flex items-center justify-center">
              <span className="grid gap-[2px] rounded-[3px] p-[2px] border border-current" style={{gridTemplateColumns:`repeat(${item.columns},1fr)`}}>
                {Array.from({length:item.count},(_,index)=><span key={index} className="w-[8px] h-[5px] rounded-[1px] bg-current opacity-75"/>)}
              </span>
            </span>
            <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">{item.label}</span>
          </button>)}
          {tab==='frame'&&BOOTH_FRAMES_STYLES.map(item=><button type="button" key={item.id} aria-label={`Khung ${item.label}`} aria-pressed={design.frame===item.id}
            disabled={disabled} onClick={()=>onChange({...design,frame:item.id})}
            className={`${control} min-w-[74px] shrink-0 flex flex-col items-center justify-center px-2 py-1.5 gap-1 ${design.frame===item.id?chosen:neutral}`}>
            <span aria-hidden="true" className="h-8 w-8 p-[3px] rounded-[5px] shadow-sm text-center" style={{background:item.background,border:`1px solid ${item.accent2}`}}>
              <span className="grid h-[22px] w-full gap-[2px]" style={{gridTemplateColumns:'1fr 1fr'}}>
                {Array.from({length:4},(_,index)=><span key={index} className="rounded-[1.5px]" style={{background:index%2===0?item.accent:item.accent2,opacity:.65}}/>)}
              </span>
            </span>
            <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">{item.label}</span>
          </button>)}
          {tab==='film'&&BOOTH_FILMS.map(item=><button type="button" key={item.id} aria-label={`Màu phim ${item.label}`} aria-pressed={design.film===item.id}
            disabled={disabled} onClick={()=>onChange({...design,film:item.id})}
            className={`${control} min-w-[74px] shrink-0 flex flex-col items-center justify-center px-2 py-1.5 gap-1 ${design.film===item.id?chosen:neutral}`}>
            <span className="w-8 h-7 rounded-[7px] shadow-sm border border-black/5" aria-hidden="true"
              style={{background:`linear-gradient(145deg, #f4e8d4, ${item.swatch} 45%, #3a2f3e)`}}/>
            <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">{item.label}</span>
          </button>)}
        </div>
      </div>
    </section>
  );
});
