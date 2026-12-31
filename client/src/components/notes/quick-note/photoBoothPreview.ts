import { getContainedCameraRect, type CameraCaptureResult } from './cameraCapture';
import { boothLayout, boothPause, decodeFrame } from './photoBooth';
import { applyBoothFilm, drawBoothFrame, getBoothFrame, type BoothDesign, type BoothFilmId } from './photoBoothDesign';
import { processBoothPixels } from './photoBoothPixels';

export const BOOTH_PREVIEW_LIMITS = { maxEdge: 1100, maxPixels: 650_000 } as const;
const PREVIEW_FRAME_EDGE=420;
export interface BoothPreviewFrames {
  /** Neutral, bounded, decoded surfaces. Never used as final output. */
  tiles: HTMLCanvasElement[];
  sizes: {width:number;height:number}[];
  filmTiles(film:BoothFilmId):readonly HTMLCanvasElement[];
  dispose():void;
}
const check=(signal:AbortSignal)=>{if(signal.aborted)throw new DOMException('Preview cancelled','AbortError');};

/** Decode and enhance each preview once; no JPEG encoding or repeated
 * denoise/sharpen on selection. Full-quality processing is deferred to Save. */
export async function prepareBoothPreviewFrames(frames:readonly CameraCaptureResult[], signal:AbortSignal, portrait:boolean):Promise<BoothPreviewFrames>{
  const tiles:HTMLCanvasElement[]=[];
  const neutral:ImageData[]=[];
  let cachedFilm:BoothFilmId|null=null,cachedTiles:HTMLCanvasElement[]=[];
  const release=(surfaces:HTMLCanvasElement[])=>{for(const tile of surfaces){tile.width=0;tile.height=0;}surfaces.length=0;};
  const dispose=()=>{release(tiles);release(cachedTiles);neutral.length=0;cachedFilm=null;};
  const filmTiles=(film:BoothFilmId):readonly HTMLCanvasElement[]=>{
    if(film==='natural')return tiles;
    if(cachedFilm===film)return cachedTiles;
    const next:HTMLCanvasElement[]=[];
    try{
      for(const source of neutral){
        const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
        next.push(canvas);
        const ctx=canvas.getContext('2d');if(!ctx)throw Error('Film preview unavailable');
        // Exactly the export color transformation at preview resolution; no
        // readback or pixel pass when only layout/frame changes.
        const pixels=new Uint8ClampedArray(source.data);applyBoothFilm(pixels,film);
        ctx.putImageData(new ImageData(pixels,source.width,source.height),0,0);
      }
      release(cachedTiles);cachedTiles=next;cachedFilm=film;
      return cachedTiles;
    }catch(err){release(next);throw err;}
  };
  try{
    for(const frame of frames){
      check(signal);
      const {image,release}=await decodeFrame(frame.blob,signal);
      const tile=document.createElement('canvas');
      tiles.push(tile);
      try{
        check(signal);
        const frameEdge=frames.length===6?340:PREVIEW_FRAME_EDGE;
        const scale=Math.min(1,frameEdge/Math.max(frame.width,frame.height));
        tile.width=Math.max(1,Math.round(frame.width*scale));tile.height=Math.max(1,Math.round(frame.height*scale));
        const ctx=tile.getContext('2d',{willReadFrequently:true});
        if(!ctx)throw new Error('Photo Booth preview canvas unavailable');
        ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
        ctx.drawImage(image,0,0,tile.width,tile.height);
        try{
          const data=ctx.getImageData(0,0,tile.width,tile.height);
          const polished=processBoothPixels(data.data,{width:tile.width,height:tile.height,portrait,sharpen:!frame.sharpened,film:'natural'});
          if(polished.changed)ctx.putImageData(data,0,0);
          neutral.push(data);
        }catch(error){check(signal);throw error;}
      }finally{release();}
      await boothPause(signal,0);
    }
    check(signal);
    return {tiles,sizes:frames.map(({width,height})=>({width,height})),filmTiles,dispose};
  }catch(error){dispose();throw error;}
}

/** Synchronous bounded preview: one frame drawing pass, with native filter
 * compositing where supported and only bounded readbacks otherwise. */
export function drawBoothPreview(canvas:HTMLCanvasElement, prepared:BoothPreviewFrames,design:BoothDesign):void{
  const layout=boothLayout(prepared.sizes,design,BOOTH_PREVIEW_LIMITS);
  if(canvas.width!==layout.width)canvas.width=layout.width;
  if(canvas.height!==layout.height)canvas.height=layout.height;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Photo Booth preview canvas unavailable');
  drawBoothFrame(ctx,getBoothFrame(design.frame),layout.width,layout.height,layout.inset,layout.footer);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  const tiles=prepared.filmTiles(design.film);
  for(let i=0;i<tiles.length;i++){
    const cell=layout.cells[i], rect=getContainedCameraRect(prepared.sizes[i],cell);
    if(!rect)throw new Error('Photo Booth preview invalid geometry');
    const x=Math.round(cell.left+rect.left),y=Math.round(cell.top+rect.top);
    const w=Math.max(1,Math.floor(rect.width)),h=Math.max(1,Math.floor(rect.height));
    ctx.drawImage(tiles[i],x,y,w,h);
  }
  canvas.dataset.boothDesign=`${design.layout}:${design.frame}:${design.film}`;
}
