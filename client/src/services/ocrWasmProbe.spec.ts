import { describe,it,expect,vi } from 'vitest';
import { readWasmHeader } from './ocrWasmProbe';
import { hasValidWasmMagicHeader } from './neuralOcrPostprocess';

describe('bounded OCR WASM diagnostic',()=>{
  it('reads a four-byte range response',async()=>{
    const header=await readWasmHeader(new Response(new Uint8Array([0,97,115,109]),{status:206}));
    expect(hasValidWasmMagicHeader(header)).toBe(true);
  });
  it('cancels a full response as soon as the prefix has arrived even when Range is ignored',async()=>{
    let pulls=0;const cancelled=vi.fn();
    const stream=new ReadableStream<Uint8Array>({
      pull(controller){pulls++;controller.enqueue(new Uint8Array(pulls===1?[0,97]:[115,109,1,2,3,4]));},
      cancel:cancelled,
    },{highWaterMark:0});
    const header=await readWasmHeader(new Response(stream));
    expect([...header]).toEqual([0,97,115,109]);
    expect(pulls).toBe(2);
    expect(cancelled).toHaveBeenCalledOnce();
  });
  it('does not accept truncated or HTML error payloads',async()=>{
    expect(hasValidWasmMagicHeader(await readWasmHeader(new Response(new Uint8Array([0,97]))))).toBe(false);
    expect(hasValidWasmMagicHeader(await readWasmHeader(new Response('<html>fallback</html>')))).toBe(false);
  });
});
