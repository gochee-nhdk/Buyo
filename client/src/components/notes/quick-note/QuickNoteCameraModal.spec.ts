import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({slots: [] as any[], effects: [] as (() => void)[], cursor: 0}));
vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof import('react')>();
  const equals = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v,i)=>Object.is(v,b[i]));
  return {
    ...original,
    useRef: (initial: any) => { const i=h.cursor++; return h.slots[i] ??= {current:initial}; },
    useState: (initial: any) => { const i=h.cursor++; if (!(i in h.slots)) h.slots[i]=initial;return [h.slots[i],(value:any)=>{h.slots[i]=typeof value==='function'?value(h.slots[i]):value;}]; },
    useCallback: (fn:any,deps: unknown[]) => {const i=h.cursor++;const slot=h.slots[i];if(!slot||!equals(slot.deps,deps))h.slots[i]={fn,deps};return h.slots[i].fn;},
    useEffect: (fn:any,deps:unknown[]) => {
      const i=h.cursor++;const prev=h.slots[i];if(prev&&equals(prev.deps,deps))return;
      h.effects.push(()=>{prev?.cleanup?.(); h.slots[i]={deps,cleanup:fn()};});
    },
  };
});
vi.mock('@/components/ui/AppleLiquidDialog',()=>({AppleLiquidDialog:()=>null}));
vi.mock('@/components/ui/AppleIcon',()=>Object.fromEntries(['SFCameraFill','SFArrowClockwise','SFCheckmark','SFExclamationmarkTriangleFill','SFXmark','SFChevronUp','SFChevronDown','SFBoltFill','SFBoltSlash','SFSunMaxFill','SFSquareGrid3x3','SFPhotoOnRectangle','SFClock','SFCircleLefthalfFilled'].map(k=>[k,()=>null])));
import { QuickNoteCameraModal } from './QuickNoteCameraModal';
import { composePhotoBooth } from './photoBooth';
import { prepareBoothPreviewFrames } from './photoBoothPreview';
vi.mock('./photoBoothPreview',()=>({prepareBoothPreviewFrames:vi.fn(async(frames:any[])=>({tiles:[],sizes:frames.map(f=>({width:f.width,height:f.height})),dispose:vi.fn(),pauseUpgrade:vi.fn(),resumeUpgrade:vi.fn()}))}));
vi.mock('./PhotoBoothReview',()=>({PhotoBoothReview:()=>null}));

vi.mock('./photoBooth', async (original) => ({ ...(await original<typeof import('./photoBooth')>()), composePhotoBooth: vi.fn(async () => ({width: 100,height: 300,blob: new Blob(['strip'],{type:'image/jpeg'}),source:'video',sharpened:true})) }));

let fakeFrameClock=0;
const video = {requestVideoFrameCallback:(cb:any)=>{queueMicrotask(()=>cb(0,{mediaTime:++fakeFrameClock,presentedFrames:fakeFrameClock}));return fakeFrameClock+1;},cancelVideoFrameCallback:()=>{},srcObject:null as unknown, play:vi.fn().mockResolvedValue(undefined), videoWidth:1920,videoHeight:1080,readyState:4};
const getUserMedia=vi.fn();
const onClose=vi.fn();
const onCapture=vi.fn();
const onUseNativeCamera=vi.fn();
const draw=vi.fn();
const toBlob=vi.fn((callback: (blob: Blob) => void)=>callback(new Blob(['jpeg'],{type:'image/jpeg'})));
const getImageData=vi.fn((_x:number,_y:number,w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}));
const putImageData=vi.fn();
const canvas={width:0,height:0,getContext:()=>({setTransform:vi.fn(),drawImage:draw,getImageData,putImageData}),toBlob};
const stage={clientWidth:1000,clientHeight:800};
const children = (node:any): any[] => !node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(children):[node,...children(node.props?.children)];
function render(open=true) {
  h.cursor=0;
  const tree=QuickNoteCameraModal({isOpen:open,onClose,onCapture,onUseNativeCamera}) as ReactElement<any>;
  const nodes=children(tree);
  const element=nodes.find(n=>n.type==='video');
  if(element?.props?.ref)element.props.ref.current=video;
  const stageElement=nodes.find(n=>n.type==='div'&&n.props.ref);
  if(stageElement?.props?.ref)stageElement.props.ref.current=stage;
  const effects=h.effects.splice(0);effects.forEach(fn=>fn());
  return {tree,nodes,element,button:(name:string)=>nodes.find(n=>n.type==='button'&&(n.props['aria-label']===name||n.props.children===name||children(n.props.children).some(c=>c.props?.children===name)))};
}
const flush=async()=>{for(let i=0;i<12;i++) await Promise.resolve();};
const stream=(hasTorch=false,facingMode:"environment"|"user"="environment")=>{
  let torch=false;
  const track={readyState:'live',stop:vi.fn(),addEventListener:vi.fn(),
    getCapabilities:()=>({torch:hasTorch}),getConstraints:()=>({width:{ideal:2560}}),getSettings:()=>({torch,facingMode}),
    applyConstraints:vi.fn(async(input:any)=>{const next=input.advanced?.find((entry:any)=>typeof entry.torch==='boolean')?.torch;if(typeof next==='boolean')torch=next;}),
  };return {track,getTracks:()=>[track],getVideoTracks:()=>[track]};
};
beforeEach(()=>{
  fakeFrameClock=0;h.slots=[];h.effects=[];vi.clearAllMocks();video.srcObject=null;video.readyState=4;
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
  vi.stubGlobal('document',{createElement:()=>canvas});
  vi.stubGlobal('ImageCapture',undefined);
  vi.stubGlobal('createImageBitmap',undefined);
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:camera-preview');
  vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
  toBlob.mockImplementation((callback)=>callback(new Blob(['jpeg'],{type:'image/jpeg'})));
});
afterEach(()=>{for(const slot of h.slots)slot?.cleanup?.();vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('camera lifecycle and responsive viewfinder',()=>{
  it('releases idle camera tracks when the tab is hidden instead of streaming in the background',async()=>{
    let handle:()=>void=()=>{};
    vi.stubGlobal('document',{hidden:false,createElement:()=>canvas,
      addEventListener:(name:string,fn:()=>void)=>{if(name==='visibilitychange')handle=fn;},removeEventListener:vi.fn()});
    const s=stream();getUserMedia.mockResolvedValueOnce(s);render();await flush();let view=render();view.element.props.onLoadedData();
    render();
    Object.defineProperty(document,'hidden',{value:true});
    handle();view=render();
    expect(s.track.stop).toHaveBeenCalledOnce();expect(video.srcObject).toBeNull();expect(view.button('Thử lại')).toBeDefined();
  });
  it('stops a late permission result after closing the camera',async()=>{
    let grant!: (s:any)=>void;getUserMedia.mockReturnValueOnce(new Promise(resolve=>{grant=resolve;}));
    render(true);render(false);const s=stream();grant(s);await flush();
    expect(s.track.stop).toHaveBeenCalledOnce();expect(video.srcObject).toBeNull();
  });
  it('ignores stale first permission when reopened and keeps newer stream active',async()=>{
    let first!: (s:any)=>void;getUserMedia.mockReturnValueOnce(new Promise(resolve=>{first=resolve;}));
    render();render(false);const newer=stream();getUserMedia.mockResolvedValueOnce(newer);render();await flush();
    const stale=stream();first(stale);await flush();
    expect(stale.track.stop).toHaveBeenCalledOnce();expect(newer.track.stop).not.toHaveBeenCalled();expect(video.srcObject).toBe(newer);
  });
  it('uses full viewport, full-frame contain, automatically enhances and gates shutter until ready',async()=>{
    const s=stream();video.readyState=1;getUserMedia.mockResolvedValueOnce(s);render();await flush();
    let view=render();expect(view.tree.props.fullscreen).toBe(true);expect(view.tree.props.contentClassName).toContain('max-w-none');
    expect(view.tree.props.closeOnBackdropClick).toBe(false);
    expect(view.element.props.className).toContain('object-contain');expect(view.button('Chụp ảnh').props.disabled).toBe(true);
    video.readyState=4;view.element.props.onLoadedData();view=render();expect(view.button('Chụp ảnh').props.disabled).toBe(false);
    view.button('Chụp ảnh').props.onClick();await flush();render();
    expect(draw).toHaveBeenCalledWith(video,0,0,1920,1080,0,0,1920,1080);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function),'image/jpeg',0.97);
    expect(getImageData).toHaveBeenCalledWith(0,0,1920,1080);
    expect(s.track.stop).toHaveBeenCalledOnce();
  });
  it('does not close or lose preview when saving fails, ignores duplicate confirmation',async()=>{
    getUserMedia.mockResolvedValueOnce(stream());render();await flush();let view=render();view.element.props.onLoadedData();render().button('Chụp ảnh').props.onClick();await flush();
    view=render();
    let finish!: (ok:boolean)=>void;onCapture.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    const save=view.button('Chèn vào ghi chú');const a=save.props.onClick();const b=save.props.onClick();await flush();await b;
    expect(onCapture).toHaveBeenCalledOnce();finish(false);await a;expect(onClose).not.toHaveBeenCalled();
    view=render();expect(view.nodes.some(n=>n.type==='img'&&n.props.alt==='Ảnh vừa chụp')).toBe(true);
    onCapture.mockResolvedValueOnce(true);await view.button('Chèn vào ghi chú').props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('aligns a toggleable rule-of-thirds grid to the actual contained live video frame',async()=>{
    getUserMedia.mockResolvedValueOnce(stream());render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    const grid=view.nodes.find(n=>n.props?.['data-camera-grid']===true);
    expect(grid.props.style).toEqual({left:0,top:118.75,width:1000,height:562.5});
    expect(grid.props['aria-hidden']).toBe('true');
    expect(view.button('Lưới bố cục 3 × 3').props['aria-pressed']).toBe(true);
    view.button('Lưới bố cục 3 × 3').props.onClick();
    expect(render().nodes.some(n=>n.props?.['data-camera-grid']===true)).toBe(false);
  });
  it('uses real confirmed hardware torch and releases the light before stopping the stream',async()=>{
    const s=stream(true);getUserMedia.mockResolvedValueOnce(s);render();await flush();let view=render();view.element.props.onLoadedData();
    render().button('Đèn camera').props.onClick();await flush();
    view=render();expect(view.button('Đèn camera').props['aria-pressed']).toBe(true);
    expect(s.track.applyConstraints).toHaveBeenCalledWith({width:{ideal:2560},advanced:[{torch:true}]});
    view.button('Đóng camera').props.onClick();await flush();
    expect(s.track.applyConstraints).toHaveBeenCalledWith({width:{ideal:2560},advanced:[{torch:false}]});
    expect(s.track.stop).toHaveBeenCalledOnce();
  });
  it('clearly disables unsupported hardware flash and offers a steady optional screen surround',async()=>{
    const s=stream();getUserMedia.mockResolvedValueOnce(s);render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    expect(view.button('Flash khi chụp').props.disabled).toBe(true);
    const light=view.button('Đèn màn hình (không phải flash)');expect(light.props['aria-pressed']).toBe(false);
    light.props.onClick();view=render();
    expect(view.button('Đèn màn hình (không phải flash)').props['aria-pressed']).toBe(true);
    expect(view.tree.props.contentClassName).toContain('camera-physical-white text-[#1d1d1f]');
    expect(view.nodes.find(n=>n.props?.['data-camera-surround']===true).props.className).toContain('camera-physical-white');
    const stage=view.nodes.find(n=>n.props?.['data-camera-preview']===true);
    expect(stage.props.className).toContain('scale-[0.62] sm:scale-50 camera-physical-white');
    expect(view.nodes.find(n=>n.props?.['data-camera-grid']===true).props.style).toEqual({left:0,top:118.75,width:1000,height:562.5});
    expect(s.track.applyConstraints).not.toHaveBeenCalled();
    view.button('Chụp ảnh').props.onClick();await flush();view=render();
    expect(view.tree.props.contentClassName).not.toContain('camera-physical-white text-[#1d1d1f]');
    expect(view.nodes.find(n=>n.props?.['data-camera-preview']===true).props.className).toContain('scale-100 bg-black');
    expect(draw).toHaveBeenCalledWith(video,0,0,1920,1080,0,0,1920,1080);
  });
  it('ignores late encoding after closing and does not publish a preview or file',async()=>{
    let finish!: (blob:Blob)=>void;
    toBlob.mockImplementationOnce((callback)=>{finish=callback;});
    const s=stream();getUserMedia.mockResolvedValueOnce(s);render();await flush();let view=render();view.element.props.onLoadedData();
    view=render();view.button('Chụp ảnh').props.onClick();render().button('Đóng camera').props.onClick();render(false);
    finish(new Blob(['late'],{type:'image/jpeg'}));await flush();
    expect(URL.createObjectURL).not.toHaveBeenCalled();expect(onCapture).not.toHaveBeenCalled();expect(s.track.stop).toHaveBeenCalledOnce();
  });
  it('exposes native camera only on getUserMedia failure and keeps one icon-only shutter in live mode',async()=>{
    const denied=new Error('denied');denied.name='NotAllowedError';
    getUserMedia.mockRejectedValueOnce(denied);render();await flush();
    const view=render();
    expect(view.button('Chụp ảnh').props.disabled).toBe(true);
    view.button('Dùng camera của thiết bị').props.onClick();
    expect(onClose).toHaveBeenCalledOnce();expect(onUseNativeCamera).toHaveBeenCalledOnce();
  });
  it('keeps screen fill independent from real torch, uses only icon controls and animates the inner disc',async()=>{
    let finish!: (blob:Blob)=>void;
    toBlob.mockImplementationOnce(callback=>{finish=callback;});
    const s=stream(true);getUserMedia.mockResolvedValueOnce(s);render();await flush();let view=render();
    view.element.props.onLoadedData();view=render();
    const buttons=view.nodes.filter(n=>n.type==='button');
    expect(buttons).toHaveLength(8);
    expect(buttons.every(b=>typeof b.props['aria-label']==='string')).toBe(true);
    expect(buttons.every(b=>typeof b.props.children!=='string'&& !children(b.props.children).some(n=>typeof n.props?.children==='string'))).toBe(true);
    expect(view.button('Tăng nét nhẹ')).toBeUndefined();
    expect(view.button('Camera thiết bị')).toBeUndefined();
    view.button('Đèn màn hình (không phải flash)').props.onClick();view=render();
    expect(view.button('Đèn camera').props['aria-pressed']).toBe(false);
    expect(view.button('Đèn màn hình (không phải flash)').props['aria-pressed']).toBe(true);
    view.button('Đèn màn hình (không phải flash)').props.onClick();view=render();
    const outer=view.button('Chụp ảnh');
    expect(outer.props.className).not.toMatch(/scale-|transition-\[transform/);
    expect(outer.props.children.props.className).toContain('group-active:scale-90');
    outer.props.onClick();view=render();
    expect(view.button('Chụp ảnh').props['aria-busy']).toBe(true);
    expect(view.button('Chụp ảnh').props.children.props.className).toContain('camera-shutter-bounce');
    expect(view.button('Chụp ảnh').props.className).not.toContain('camera-shutter-bounce');
    finish(new Blob(['ok'],{type:'image/jpeg'}));await flush();
    view=render();expect(view.button('Chèn vào ghi chú')).toBeDefined();
    expect(view.button('Chụp ảnh')).toBeUndefined();
  });
});

describe('BuyoBooth in the Note camera entry point', () => {
  it('counts down three distinct frames, rejects double shutter, previews and saves only one strip', async () => {
    vi.useFakeTimers();
    try {
      const camera=stream(); getUserMedia.mockResolvedValueOnce(camera);
      render(); await flush(); let view=render(); view.element.props.onLoadedData(); view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth'); view=render();
      expect(view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.activeId).toBe('booth');
      const shutter=view.button('Chụp BuyoBooth'); shutter.props.onClick(); shutter.props.onClick();
      view=render(); expect(view.button('Hủy BuyoBooth')).toBeDefined();
      expect(draw).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000); expect(draw).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(6000); await flush(); view=render();
      expect(draw).toHaveBeenCalledTimes(3);
      expect(prepareBoothPreviewFrames).toHaveBeenCalledTimes(1);
      expect(composePhotoBooth).not.toHaveBeenCalled();
      expect(camera.track.stop).toHaveBeenCalledOnce();
      expect(view.nodes.some(n=>n.props?.prepared&&n.props?.design)).toBe(true);
      onCapture.mockResolvedValueOnce(true); await view.button('Chèn vào ghi chú').props.onClick();
      expect(composePhotoBooth).toHaveBeenCalledTimes(1);
      expect(onCapture).toHaveBeenCalledOnce();
      expect(onCapture.mock.calls[0][0].name).toMatch(/^BuyoBooth_/);
    } finally { vi.useRealTimers(); }
  });
  it('keeps countdown in shutter controls and powers down the camera before preview retouch', async()=>{
    vi.useFakeTimers();
    try{
      const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
      const original=vi.mocked(prepareBoothPreviewFrames).getMockImplementation()!;
      vi.mocked(prepareBoothPreviewFrames).mockImplementationOnce(async(...args)=>{
        expect(camera.track.stop).toHaveBeenCalledOnce();expect(video.srcObject).toBeNull();
        return original(...args);
      });
      render();await flush();let view=render();view.element.props.onLoadedData();view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');
      view=render();const onDesign=view.nodes.find(n=>n.props?.design&&typeof n.props.onChange==='function').props.onChange;
      view.button('Chụp BuyoBooth').props.onClick();
      view=render();
      expect(view.nodes.find(n=>n.props?.design&&typeof n.props.onChange==='function').props.onChange).toBe(onDesign);
      const stage=view.nodes.find(n=>n.props?.['data-camera-preview']);
      const shutterbar=view.nodes.find(n=>n.props?.['data-camera-shutterbar']);
      expect(children(stage).some(n=>n.props?.['data-booth-countdown'])).toBe(false);
      expect(children(shutterbar).some(n=>n.props?.['data-booth-countdown'])).toBe(true);
      await vi.advanceTimersByTimeAsync(9000);await flush();view=render();
      expect(prepareBoothPreviewFrames).toHaveBeenCalledOnce();
      expect(view.button('Chèn vào ghi chú')).toBeDefined();
      expect(camera.track.stop).toHaveBeenCalledOnce();
    }finally{vi.useRealTimers();}
  });
  it('captures six distinct frames in the selected grid and one output', async()=>{
    vi.useFakeTimers();
    try{
      const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
      render();await flush();let view=render();view.element.props.onLoadedData();view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');view=render();
      const controls=view.nodes.find(n=>n.props?.design&&typeof n.props.onChange==='function');
      expect(controls).toBeDefined();
      controls.props.onChange({layout:'grid-6',frame:'sweet',film:'golden'});view=render();
      view.button('Chụp BuyoBooth').props.onClick();
      await vi.advanceTimersByTimeAsync(18000);await flush();view=render();
      expect(draw).toHaveBeenCalledTimes(6);
      expect(composePhotoBooth).not.toHaveBeenCalled();
      expect(prepareBoothPreviewFrames).toHaveBeenCalledTimes(1);
      expect(view.button('Chèn vào ghi chú')).toBeDefined();
      // Rapid restyling changes the review immediately; no repeat preparation
      // or high-res export. Confirm uses only the newest design.
      const restyle=view.nodes.find(n=>n.props?.design&&typeof n.props.onChange==='function');
      restyle.props.onChange({layout:'wide-6',frame:'cosmic',film:'journal'});view=render();
      view.nodes.find(n=>n.props?.design&&typeof n.props.onChange==='function').props.onChange({layout:'grid-6',frame:'sweet',film:'golden'});view=render();
      expect(view.nodes.find(n=>n.props?.prepared&&n.props?.design).props.design).toEqual({layout:'grid-6',frame:'sweet',film:'golden'});
      expect(composePhotoBooth).not.toHaveBeenCalled();
      expect(prepareBoothPreviewFrames).toHaveBeenCalledTimes(1);
      onCapture.mockResolvedValueOnce(true);await view.button('Chèn vào ghi chú').props.onClick();
      expect(composePhotoBooth).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({blob:expect.any(Blob)})]),expect.any(AbortSignal),expect.any(Boolean),{layout:'grid-6',frame:'sweet',film:'golden'});
      expect(vi.mocked(composePhotoBooth).mock.calls[0][0]).toHaveLength(6);
    }finally{vi.useRealTimers();}
  });

  it('retains all captured frames and retries composition without posing again',async()=>{
    vi.useFakeTimers();
    try{
      vi.stubGlobal('window',{setTimeout,addEventListener:vi.fn(),removeEventListener:vi.fn()});
      const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
      vi.mocked(prepareBoothPreviewFrames).mockRejectedValueOnce(new Error('synthetic canvas failure'));
      render();await flush();let view=render();view.element.props.onLoadedData();view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');render().button('Chụp BuyoBooth').props.onClick();
      await vi.advanceTimersByTimeAsync(9000);await flush();view=render();
      expect(draw).toHaveBeenCalledTimes(3);
      expect(view.button('Chèn vào ghi chú')).toBeUndefined();
      expect(view.button('Thử ghép lại')).toBeDefined();
      view.button('Thử ghép lại').props.onClick();
      await vi.advanceTimersByTimeAsync(100);await flush();view=render();
      expect(prepareBoothPreviewFrames).toHaveBeenCalledTimes(2);
      expect(vi.mocked(prepareBoothPreviewFrames).mock.calls[0][0]).toBe(vi.mocked(prepareBoothPreviewFrames).mock.calls[1][0]);
      expect(composePhotoBooth).not.toHaveBeenCalled();
      expect(draw).toHaveBeenCalledTimes(3);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(view.button('Chèn vào ghi chú')).toBeDefined();
    }finally{vi.useRealTimers();}
  });

  it('keeps original frames on export failure and reuses a completed file for a storage retry',async()=>{
    vi.useFakeTimers();
    try{
      const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
      render();await flush();let view=render();view.element.props.onLoadedData();view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');render().button('Chụp BuyoBooth').props.onClick();
      await vi.advanceTimersByTimeAsync(9000);await flush();view=render();
      vi.mocked(composePhotoBooth).mockRejectedValueOnce(new Error('Export failed'));
      await view.button('Chèn vào ghi chú').props.onClick();view=render();
      expect(onCapture).not.toHaveBeenCalled();expect(view.nodes.some(n=>n.props?.prepared&&n.props?.design)).toBe(true);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      onCapture.mockResolvedValueOnce(false);
      await view.button('Chèn vào ghi chú').props.onClick();view=render();
      expect(composePhotoBooth).toHaveBeenCalledTimes(2);expect(onCapture).toHaveBeenCalledTimes(1);
      onCapture.mockResolvedValueOnce(true);
      await view.button('Chèn vào ghi chú').props.onClick();
      expect(composePhotoBooth).toHaveBeenCalledTimes(2);expect(onCapture).toHaveBeenCalledTimes(2);
      expect(onClose).toHaveBeenCalledOnce();
    }finally{vi.useRealTimers();}
  });

  it('cancels countdown without restarting the live camera or publishing a result', async () => {
    vi.useFakeTimers();
    try {
      const camera=stream(); getUserMedia.mockResolvedValueOnce(camera);
      render(); await flush(); let view=render(); view.element.props.onLoadedData(); view=render();
      view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth'); render().button('Chụp BuyoBooth').props.onClick();
      await vi.advanceTimersByTimeAsync(3000); expect(draw).toHaveBeenCalledTimes(1);
      render().button('Hủy BuyoBooth').props.onClick(); await flush();
      await vi.advanceTimersByTimeAsync(12000); await flush(); view=render();
      expect(draw).toHaveBeenCalledTimes(1); expect(composePhotoBooth).not.toHaveBeenCalled();
      expect(camera.track.stop).not.toHaveBeenCalled();
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(onCapture).not.toHaveBeenCalled(); expect(view.button('Chèn vào ghi chú')).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

it('stops a BuyoBooth session when the tab becomes hidden', async()=>{
  vi.useFakeTimers();
  try {
    let visibility!:()=>void;
    const fakeDocument={createElement:()=>canvas, hidden:false,
      addEventListener:vi.fn((_name:string,callback:()=>void)=>{visibility=callback;}),
      removeEventListener:vi.fn()};
    vi.stubGlobal('document',fakeDocument);
    const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
    render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');render().button('Chụp BuyoBooth').props.onClick();
    fakeDocument.hidden=true;visibility();await vi.advanceTimersByTimeAsync(12000);await flush();
    view=render();expect(draw).not.toHaveBeenCalled();expect(onCapture).not.toHaveBeenCalled();
    expect(camera.track.stop).toHaveBeenCalledOnce();expect(view.button('Thử lại')).toBeDefined();
  } finally {vi.useRealTimers();}
});

it('uses selected countdown and front flash only during exposure, cancels cleanly',async()=>{
  vi.useFakeTimers();
  try{
    const camera=stream(false,'user');getUserMedia.mockResolvedValueOnce(camera);
    render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');view=render();
    const studio=view.nodes.find(n=>typeof n.props?.onCountdown==='function');
    studio.props.onCountdown(5);view=render();
    view.button('Chụp BuyoBooth').props.onClick();
    await vi.advanceTimersByTimeAsync(4999);
    expect(draw).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);view=render();
    expect(view.nodes.some(n=>n.props?.['data-photo-booth-screen-flash']===true)).toBe(true);
    await vi.advanceTimersByTimeAsync(200);await flush();view=render();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(view.nodes.some(n=>n.props?.['data-photo-booth-screen-flash']===true)).toBe(false);
    view.button('Hủy BuyoBooth').props.onClick();await flush();
    await vi.advanceTimersByTimeAsync(25000);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(camera.track.stop).not.toHaveBeenCalled();
  }finally{vi.useRealTimers();}
});

it('briefly illuminates rear video with the confirmed torch then turns it off',async()=>{
  vi.useFakeTimers();
  try{
    const camera=stream(true,'environment');getUserMedia.mockResolvedValueOnce(camera);
    render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');render().button('Chụp BuyoBooth').props.onClick();
    await vi.advanceTimersByTimeAsync(3000);
    expect(camera.track.getSettings().torch).toBe(true);
    expect(draw).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(160);await flush();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(camera.track.getSettings().torch).toBe(false);
    render().button('Hủy BuyoBooth').props.onClick();await flush();
    expect(camera.track.getSettings().torch).toBe(false);
    expect(camera.track.stop).not.toHaveBeenCalled();
  }finally{vi.useRealTimers();}
});

it('switches Camera and BuyoBooth without reopening or replacing the live video', async()=>{
  const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
  render();await flush();let view=render();view.element.props.onLoadedData();view=render();
  const select=()=>view.nodes.find(n=>n.props?.label==='Chế độ chụp');
  expect(select().props.activeId).toBe('camera');
  select().props.onChange('booth');view=render();expect(select().props.activeId).toBe('booth');
  select().props.onChange('camera');view=render();expect(select().props.activeId).toBe('camera');
  expect(getUserMedia).toHaveBeenCalledTimes(1);expect(camera.track.stop).not.toHaveBeenCalled();
  expect(video.srcObject).toBe(camera);
});

it('Camera timer is cancellable and does not restart camera; chosen filter persists into actual capture',async()=>{
  vi.useFakeTimers();
  try{
    const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
    render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    view.button('Hẹn giờ chụp').props.onClick();view=render();
    view.button('Camera 2 giây').props.onClick();view=render();
    view.button('Màu chụp').props.onClick();view=render();
    view.button('Camera màu Noir').props.onClick();view=render();
    expect(view.element.props.style.filter).not.toBe('none');
    view.button('Chụp ảnh').props.onClick();view=render();
    expect(view.button('Hủy hẹn giờ chụp')).toBeDefined();
    expect(view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);view.button('Hủy hẹn giờ chụp').props.onClick();await flush();
    await vi.advanceTimersByTimeAsync(3000);view=render();
    expect(draw).not.toHaveBeenCalled();expect(getUserMedia).toHaveBeenCalledTimes(1);
    view.button('Chụp ảnh').props.onClick();await vi.advanceTimersByTimeAsync(2000);await flush();view=render();
    expect(draw).toHaveBeenCalledTimes(1);expect(putImageData).toHaveBeenCalled();
    expect(view.nodes.some(n=>n.type==='img'&&n.props.alt==='Ảnh vừa chụp')).toBe(true);
  }finally{vi.useRealTimers();}
});

it('retains the first two successful exposures when shot 3 fails twice and resumes only missing shots',async()=>{
  vi.useFakeTimers();
  try{
    const camera=stream();getUserMedia.mockResolvedValueOnce(camera);
    let encodeCalls=0;
    toBlob.mockImplementation(cb=>{encodeCalls++;cb(encodeCalls===3||encodeCalls===4?null as any:new Blob(['jpeg'],{type:'image/jpeg'}));});
    render();await flush();let view=render();view.element.props.onLoadedData();view=render();
    view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.onChange('booth');view=render();
    view.button('Chụp BuyoBooth').props.onClick();
    await vi.advanceTimersByTimeAsync(12_000);await flush();view=render();
    expect(composePhotoBooth).not.toHaveBeenCalled();
    expect(view.nodes.find(n=>n.props?.partialCount===2)).toBeDefined();
    expect(view.nodes.find(n=>n.props?.label==='Chế độ chụp').props.disabled).toBe(true);
    view.button('Chụp BuyoBooth').props.onClick();
    await vi.advanceTimersByTimeAsync(3000);await flush();view=render();
    expect(composePhotoBooth).not.toHaveBeenCalled();
    expect(vi.mocked(prepareBoothPreviewFrames).mock.calls[0][0]).toHaveLength(3);
    expect(encodeCalls).toBe(5);expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(view.button('Chèn vào ghi chú')).toBeDefined();
  }finally{vi.useRealTimers();}
});
