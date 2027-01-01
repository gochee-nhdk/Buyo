/** Browser-native bounded tile decode in a worker. The source remains an
 * encoded camera exposure; no full-resolution canvas or GPU readback is
 * requested on the UI thread. Older browsers use the caller's local fallback. */
export async function decodeBoothTilePixels(blob:Blob,width:number,height:number,maxPixels:number):Promise<ImageData>{
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    width*height>maxPixels||!blob.size)throw Error('Invalid Photo Booth decode');
  const canvas=new OffscreenCanvas(width,height);
  let bitmap:ImageBitmap|null=null;
  try{
    // Resizing while decoding lets capable browsers avoid a large intermediate
    // texture. Safari versions which reject the resize options still work.
    try{bitmap=await createImageBitmap(blob,{resizeWidth:width,resizeHeight:height,resizeQuality:'high'});}
    catch{bitmap=await createImageBitmap(blob);}
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw Error('Photo Booth worker canvas unavailable');
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,width,height);
    return ctx.getImageData(0,0,width,height);
  }finally{bitmap?.close();canvas.width=0;canvas.height=0;}
}
