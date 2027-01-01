import { processBoothPixels, type BoothPixelOptions } from './photoBoothPixels';
import { decodeBoothTilePixels } from './photoBoothTileDecode';

type Request={ options:BoothPixelOptions }&({buffer:ArrayBuffer}|{blob:Blob});
const scope=self as unknown as {
  onmessage: ((event:MessageEvent<Request>)=>void)|null;
  postMessage(value:unknown, transfer?:Transferable[]):void;
};
scope.onmessage=async event=>{
  const {options}=event.data;
  try{
    if(!Number.isSafeInteger(options.width)||!Number.isSafeInteger(options.height)||options.width<1||options.height<1||options.width*options.height>4_200_000)throw Error('Invalid Photo Booth tile');
    const decoded='blob' in event.data;
    const buffer=decoded
      ? (await decodeBoothTilePixels(event.data.blob,options.width,options.height,4_200_000)).data.buffer as ArrayBuffer
      : event.data.buffer;
    if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==options.width*options.height*4)throw Error('Invalid Photo Booth tile buffer');
    const data=new Uint8ClampedArray(buffer);
    if(decoded){
      // Main-thread fallback composites any non-opaque source against the
      // selected frame before retouch; direct putImageData must not erase it.
      for(let i=3;i<data.length;i+=4)if(data[i]!==255)throw Error('Transparent Photo Booth tile');
    }
    const result=processBoothPixels(data,options);
    scope.postMessage({...result,buffer},[buffer]);
  }catch{scope.postMessage({error:true});}
};
