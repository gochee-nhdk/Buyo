import { processBoothPixels, type BoothPixelOptions } from './photoBoothPixels';
import { applyBoothFilm, type BoothFilmId } from './photoBoothDesign';

type Request = {
  id:number;buffer:ArrayBuffer;width:number;height:number;
} & ({operation:'neutral';portrait:boolean;sharpen:boolean}|{operation:'film';film:BoothFilmId});
const scope=self as unknown as {
  onmessage: ((event:MessageEvent<Request>)=>void)|null;
  postMessage(value:unknown, transfer?:Transferable[]):void;
};
scope.onmessage=({data})=>{
  const {id,buffer,width,height}=data;
  try{
    if(!(buffer instanceof ArrayBuffer)||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||
      width<1||height<1||width*height>3_000_000||buffer.byteLength!==width*height*4)throw Error('Invalid review tile');
    const pixels=new Uint8ClampedArray(buffer);
    if(data.operation==='neutral'){
      const options:BoothPixelOptions={width,height,portrait:data.portrait,sharpen:data.sharpen,film:'natural'};
      processBoothPixels(pixels,options);
    }else if(data.operation==='film')applyBoothFilm(pixels,data.film);
    else throw Error('Invalid review operation');
    scope.postMessage({id,buffer},[buffer]);
  }catch{scope.postMessage({id,error:true});}
};
