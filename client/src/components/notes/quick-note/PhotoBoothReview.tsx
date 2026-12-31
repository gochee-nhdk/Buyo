import React,{ useEffect,useLayoutEffect,useRef } from 'react';
import { drawBoothPreview,type BoothPreviewFrames } from './photoBoothPreview';
import type { BoothDesign } from './photoBoothDesign';

/** The canvas stays mounted during design changes: only a small texture is
 * repainted before the next browser paint; no loader or URL replacement. */
export function PhotoBoothReview({prepared,design,onError,onReady}:{prepared:BoothPreviewFrames;design:BoothDesign;onError:()=>void;onReady:()=>void}){
  const canvasRef=useRef<HTMLCanvasElement>(null),scratchRef=useRef<HTMLCanvasElement|null>(null);
  useEffect(()=>()=>{const scratch=scratchRef.current;if(scratch){scratch.width=0;scratch.height=0;scratchRef.current=null;}},[]);
  useLayoutEffect(()=>{
    if(!canvasRef.current)return;
    try{
      const scratch=scratchRef.current??(scratchRef.current=document.createElement('canvas'));
      drawBoothPreview(scratch,prepared,design);
      const display=canvasRef.current,ctx=display.getContext('2d');
      if(!ctx)throw new Error('Preview unavailable');
      // Publish only a complete frame. No partially updated image or blank
      // between styles if the offscreen draw fails.
      if(display.width!==scratch.width)display.width=scratch.width;
      if(display.height!==scratch.height)display.height=scratch.height;
      ctx.drawImage(scratch,0,0);
      display.dataset.boothDesign=scratch.dataset.boothDesign;
      onReady();
    }catch{onError();}
  },[prepared,design,onError,onReady]);
  return <canvas ref={canvasRef} role="img" aria-label="Ảnh BuyoBooth" className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter" data-booth-preview/>;
}
