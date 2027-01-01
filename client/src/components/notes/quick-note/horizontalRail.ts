import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { getMotionScrollBehavior } from '@/lib/reducedMotion';

export interface RailGeometry { left: number; viewport: number; content: number; }
export interface RailWheelDelta { deltaX: number; deltaY: number; deltaMode: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; }
const EDGE_EPSILON = 1;
const clamp = (value:number,min:number,max:number) => Math.min(max,Math.max(min,value));
export function railEdges({left,viewport,content}:RailGeometry) {
  const max=Math.max(0,content-viewport);
  return {overflow:max>EDGE_EPSILON, before:left>EDGE_EPSILON, after:left<max-EDGE_EPSILON};
}
/** Translate only a vertical wheel on an actually scrollable rail. Native
 * horizontal touchpads, Shift-wheel, pinch/zoom and edge chaining remain native. */
export function horizontalWheelTarget(event:RailWheelDelta,geometry:RailGeometry):number|null {
  const {left,viewport,content}=geometry;
  if(event.ctrlKey||event.metaKey||event.shiftKey||event.deltaX!==0||!Number.isFinite(event.deltaY)||event.deltaY===0||viewport<=0)return null;
  const max=Math.max(0,content-viewport);
  if(max<=EDGE_EPSILON)return null;
  const multiplier=event.deltaMode===1?16:event.deltaMode===2?viewport:1;
  const target=clamp(left+event.deltaY*multiplier,0,max);
  return Math.abs(target-left)<.01?null:target;
}
export function railRevealTarget(geometry:RailGeometry,itemLeft:number,itemWidth:number,padding=6):number|null {
  const {left,viewport,content}=geometry;
  const max=Math.max(0,content-viewport);
  if(max<=EDGE_EPSILON||viewport<=0)return null;
  if(itemLeft<left+padding)return clamp(itemLeft-padding,0,max);
  if(itemLeft+itemWidth>left+viewport-padding)return clamp(itemLeft+itemWidth-viewport+padding,0,max);
  return null;
}
export function railPageTarget(geometry:RailGeometry,direction:-1|1,anchors:readonly number[]=[]):number {
  const {left,viewport,content}=geometry;
  const max=Math.max(0,content-viewport);
  const nominal=clamp(left+direction*Math.max(36,viewport*.78),0,max);
  if(nominal===0||nominal===max)return nominal;
  // Page controls stop on a card edge. Wheel/trackpad motion remains
  // continuous; no scroll-snap fighting fine-grained input.
  const candidates=anchors.map(anchor=>clamp(anchor,0,max)).filter(anchor=>direction*(anchor-left)>EDGE_EPSILON);
  return candidates.reduce((best,anchor)=>Math.abs(anchor-nominal)<Math.abs(best-nominal)?anchor:best,
    candidates[0]??nominal);
}
const measurements=(el:HTMLElement):RailGeometry=>({left:el.scrollLeft,viewport:el.clientWidth,content:el.scrollWidth});
const initialEdges={overflow:false,before:false,after:false};
export function useHorizontalRail(selectionKey:string) {
  const railRef=useRef<HTMLDivElement>(null);
  const contentRef=useRef<HTMLDivElement>(null);
  const [edges,setEdges]=useState(initialEdges);
  const updateEdges=useCallback(()=>{
    const rail=railRef.current;
    if(!rail)return;
    const next=railEdges(measurements(rail));
    setEdges(previous=>previous.overflow===next.overflow&&previous.before===next.before&&previous.after===next.after?previous:next);
  },[]);
  const revealSelected=useCallback(()=>{
    const rail=railRef.current,content=contentRef.current;
    const selected=content?.querySelector<HTMLButtonElement>('button[aria-pressed="true"],button[role="tab"][aria-selected="true"]');
    if(!rail||!selected)return;
    // The inner row is position:relative and begins at the rail's scroll
    // origin. offset geometry is independent of the button's press transform.
    const target=railRevealTarget(measurements(rail),selected.offsetLeft,selected.offsetWidth);
    if(target!==null&&Math.abs(target-rail.scrollLeft)>.1)rail.scrollLeft=target;
  },[]);
  useLayoutEffect(()=>{
    const rail=railRef.current,content=contentRef.current;
    if(!rail||!content)return;
    let frame=0;
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;updateEdges();});};
    const onWheel=(event:WheelEvent)=>{
      const target=horizontalWheelTarget(event,measurements(rail));
      if(target===null||!event.cancelable)return;
      event.preventDefault();
      // Direct retarget: no smooth-scroll queue for high-frequency wheel input.
      rail.scrollLeft=target;
      schedule();
    };
    const onFocus=(event:FocusEvent)=>{
      const item=event.target instanceof HTMLElement?event.target.closest<HTMLButtonElement>('button'):null;
      if(!item||!content.contains(item))return;
      const target=railRevealTarget(measurements(rail),item.offsetLeft,item.offsetWidth);
      if(target!==null)rail.scrollLeft=target;
    };
    rail.addEventListener('wheel',onWheel,{passive:false});
    rail.addEventListener('scroll',schedule,{passive:true});
    rail.addEventListener('focusin',onFocus);
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>{revealSelected();updateEdges();});
    observer?.observe(rail);observer?.observe(content);
    revealSelected();updateEdges();
    return()=>{observer?.disconnect();rail.removeEventListener('wheel',onWheel);rail.removeEventListener('scroll',schedule);rail.removeEventListener('focusin',onFocus);if(frame)cancelAnimationFrame(frame);};
  },[revealSelected,updateEdges]);
  useLayoutEffect(()=>{revealSelected();updateEdges();},[selectionKey,revealSelected,updateEdges]);
  const move=useCallback((direction:-1|1)=>{
    const rail=railRef.current;
    if(!rail)return;
    const anchors=Array.from(contentRef.current?.querySelectorAll<HTMLButtonElement>('button')??[],item=>item.offsetLeft-6);
    const target=railPageTarget(measurements(rail),direction,anchors);
    if(Math.abs(target-rail.scrollLeft)>EDGE_EPSILON)rail.scrollTo({left:target,behavior:getMotionScrollBehavior()});
  },[]);
  return {railRef,contentRef,edges,move};
}
