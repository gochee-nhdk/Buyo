import { processBoothPixels, type BoothPixelOptions } from './photoBoothPixels';

const scope=self as unknown as {
  onmessage: ((event:MessageEvent<{buffer:ArrayBuffer;options:BoothPixelOptions}>)=>void)|null;
  postMessage(value:unknown, transfer?:Transferable[]):void;
};
scope.onmessage=event=>{
  const {buffer,options}=event.data;
  try{
    if(!(buffer instanceof ArrayBuffer)||!Number.isSafeInteger(options.width)||!Number.isSafeInteger(options.height)||options.width<1||options.height<1||options.width*options.height>4_200_000||buffer.byteLength!==options.width*options.height*4)throw Error('Invalid Photo Booth tile');
    const data=new Uint8ClampedArray(buffer);
    const result=processBoothPixels(data,options);
    scope.postMessage({...result,buffer},[buffer]);
  }catch{
    scope.postMessage({error:true});
  }
};
