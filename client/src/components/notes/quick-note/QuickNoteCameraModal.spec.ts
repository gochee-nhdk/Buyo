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
vi.mock('@/components/ui/AppleIcon',()=>Object.fromEntries(['SFCameraFill','SFArrowClockwise','SFCheckmark','SFExclamationmarkTriangleFill','SFXmark'].map(k=>[k,()=>null])));
import { QuickNoteCameraModal } from './QuickNoteCameraModal';

const video = {srcObject:null as unknown, play:vi.fn().mockResolvedValue(undefined), videoWidth:1920,videoHeight:1080,readyState:4};
const getUserMedia=vi.fn();
const onClose=vi.fn();
const onCapture=vi.fn();
const draw=vi.fn();
const canvas={width:0,height:0,getContext:()=>({translate:vi.fn(),scale:vi.fn(),drawImage:draw}),toDataURL:()=> 'data:image/jpeg;base64,AAAA'};
const children = (node:any): any[] => !node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(children):[node,...children(node.props?.children)];
function render(open=true) {
  h.cursor=0;
  const tree=QuickNoteCameraModal({isOpen:open,onClose,onCapture}) as ReactElement<any>;
  const nodes=children(tree);
  const element=nodes.find(n=>n.type==='video');
  if(element?.props?.ref)element.props.ref.current=video;
  const effects=h.effects.splice(0);effects.forEach(fn=>fn());
  return {tree,nodes,element,button:(name:string)=>nodes.find(n=>n.type==='button'&&(n.props['aria-label']===name||n.props.children===name||children(n.props.children).some(c=>c.props?.children===name)))};
}
const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
const stream=()=>{const track={stop:vi.fn(),addEventListener:vi.fn()};return {track,getTracks:()=>[track],getVideoTracks:()=>[track]}};
beforeEach(()=>{
  h.slots=[];h.effects=[];vi.clearAllMocks();video.srcObject=null;
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
  vi.stubGlobal('document',{createElement:()=>canvas});
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({blob:async()=>new Blob(['jpeg'],{type:'image/jpeg'})}));
});
afterEach(()=>{for(const slot of h.slots)slot?.cleanup?.();vi.unstubAllGlobals();});
describe('camera lifecycle and responsive viewfinder',()=>{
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
  it('uses large bounded panel, full-frame contain and gates shutter until loaded video',async()=>{
    const s=stream();getUserMedia.mockResolvedValueOnce(s);render();await flush();
    let view=render();expect(view.tree.props.contentClassName).toContain('max-w-[1120px]');
    expect(view.element.props.className).toContain('object-contain');expect(view.button('Chụp ảnh').props.disabled).toBe(true);
    view.element.props.onLoadedData();view=render();expect(view.button('Chụp ảnh').props.disabled).toBe(false);
    view.button('Chụp ảnh').props.onClick();render();
    expect(draw).toHaveBeenCalledWith(video,0,0,1920,1080);
    expect(s.track.stop).toHaveBeenCalledOnce();
  });
  it('does not close or lose preview when saving fails, ignores duplicate confirmation',async()=>{
    getUserMedia.mockResolvedValueOnce(stream());render();await flush();let view=render();view.element.props.onLoadedData();render().button('Chụp ảnh').props.onClick();
    view=render();
    let finish!: (ok:boolean)=>void;onCapture.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    const save=view.button('Chèn vào ghi chú');const a=save.props.onClick();const b=save.props.onClick();await flush();await b;
    expect(onCapture).toHaveBeenCalledOnce();finish(false);await a;expect(onClose).not.toHaveBeenCalled();
    view=render();expect(view.nodes.some(n=>n.type==='img'&&n.props.alt==='Ảnh vừa chụp')).toBe(true);
    onCapture.mockResolvedValueOnce(true);await view.button('Chèn vào ghi chú').props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
