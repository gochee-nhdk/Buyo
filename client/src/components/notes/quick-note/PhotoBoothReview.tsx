import React,{ useEffect,useLayoutEffect,useRef,useState } from 'react';
import { drawBoothPreview,type BoothPreviewFrames } from './photoBoothPreview';
import type { BoothDesign } from './photoBoothDesign';

/** Publish the fast exact preview before the next paint. A separate worker
 * later refines the current design; complete high-resolution tiles never
 * replace a newer film selection. The display remains mounted throughout. */
export function PhotoBoothReview({prepared,design,onError,onReady}:{prepared:BoothPreviewFrames;design:BoothDesign;onError:()=>void;onReady:()=>void}){
  const canvasRef=useRef<HTMLCanvasElement>(null),scratchRef=useRef<HTMLCanvasElement|null>(null);
  const [qualityRevision,setQualityRevision]=useState(0);
  useEffect(()=>()=>{const scratch=scratchRef.current;if(scratch){scratch.width=0;scratch.height=0;scratchRef.current=null;}},[]);
  useEffect(()=>prepared.subscribeUpgrade(()=>setQualityRevision(value=>value+1)),[prepared]);
  useEffect(()=>{prepared.requestUpgrade(design.film);},[prepared,design.film]);
  useLayoutEffect(()=>{
    if(!canvasRef.current)return;
    try{
      const scratch=scratchRef.current??(scratchRef.current=document.createElement('canvas'));
      try{drawBoothPreview(scratch,prepared,design);}
      catch{drawBoothPreview(scratch,prepared,design,true);}
      const display=canvasRef.current,ctx=display.getContext('2d');
      if(!ctx)throw Error('Preview unavailable');
      if(display.width!==scratch.width)display.width=scratch.width;
      if(display.height!==scratch.height)display.height=scratch.height;
      ctx.drawImage(scratch,0,0);
      display.dataset.boothDesign=scratch.dataset.boothDesign;
      display.dataset.boothQuality=scratch.dataset.boothQuality;
      onReady();
    }catch{onError();}
  },[prepared,design,onError,onReady,qualityRevision]);
  return <canvas ref={canvasRef} role="img" aria-label="Ảnh BuyoBooth" className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter" data-booth-preview/>;
}
