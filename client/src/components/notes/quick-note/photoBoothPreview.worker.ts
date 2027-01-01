import { processBoothPixels, type BoothPixelOptions } from './photoBoothPixels';
import { applyBoothFilm, type BoothFilmId } from './photoBoothDesign';
import { decodeBoothTilePixels } from './photoBoothTileDecode';

type Request = {
  id:number;width:number;height:number;
} & ({operation:'decode-neutral';blob:Blob;portrait:boolean;sharpen:boolean}|
  {operation:'neutral';buffer:ArrayBuffer;portrait:boolean;sharpen:boolean}|
  {operation:'film';buffer:ArrayBuffer;film:BoothFilmId});
const scope=self as unknown as {
  onmessage: ((event:MessageEvent<Request>)=>void)|null;
  postMessage(value:unknown, transfer?:Transferable[]):void;
};
scope.onmessage=async({data})=>{
  const {id,width,height}=data;
  try{
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||
      width<1||height<1||width*height>3_000_000)throw Error('Invalid review tile');
    const buffer=data.operation==='decode-neutral'
      ? (await decodeBoothTilePixels(data.blob,width,height,3_000_000)).data.buffer as ArrayBuffer
      : data.buffer;
    if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==width*height*4)throw Error('Invalid review tile data');
    const pixels=new Uint8ClampedArray(buffer);
    if(data.operation==='neutral'||data.operation==='decode-neutral'){
      const options:BoothPixelOptions={width,height,portrait:data.portrait,sharpen:data.sharpen,film:'natural'};
      processBoothPixels(pixels,options);
    }else if(data.operation==='film')applyBoothFilm(pixels,data.film);
    else throw Error('Invalid review operation');
    scope.postMessage({id,buffer},[buffer]);
  }catch{scope.postMessage({id,error:true});}
};
