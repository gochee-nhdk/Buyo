import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Minimal deterministic hook harness: persistent refs/state across render calls,
// no browser device or provider network access. Exercises actual hook handlers.
const h = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
const mockApi = vi.hoisted(() => ({ post: vi.fn() }));
const pool = vi.hoisted(() => ({ current: [] as any[] }));
vi.mock('react', () => ({
  useState: (initial: any) => {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = typeof initial === 'function' ? initial() : initial;
    return [h.slots[i], (next: any) => { h.slots[i] = typeof next === 'function' ? next(h.slots[i]) : next; }];
  },
  useRef: (initial: any) => {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = { current: initial };
    return h.slots[i];
  },
  useCallback: (fn: any) => fn,
  useEffect: (effect: any) => { if (!h.cleanups.length) { const cleanup = effect(); if (cleanup) h.cleanups.push(cleanup); } },
}));
vi.mock('@/services/geminiKeyPool', () => ({
  getGeminiKeysPool: () => pool.current, detectProvider: () => 'gemini',
}));
vi.mock('@/services/aiResource/apiKeyScheduler', () => ({
  selectEligibleCredentials: (items: any[]) => items.map(item => ({ item })),
}));
vi.mock('@/lib/api', () => ({ api: mockApi }));
import { useVoiceDictation } from './useVoiceDictation';

class SpeechMock {
  static sessions: SpeechMock[] = [];
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((error: any) => void) | null = null;
  onresult: ((result: any) => void) | null = null;
  constructor() { SpeechMock.sessions.push(this); }
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
}
class RecorderMock {
  static sessions: RecorderMock[] = [];
  static isTypeSupported = () => true;
  mimeType = 'audio/webm';
  state = 'inactive';
  ondataavailable: ((event: any) => void) | null = null;
  onstop: (() => Promise<void>) | null = null;
  onerror: (() => void) | null = null;
  constructor() { RecorderMock.sessions.push(this); }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; }
}
const result = (transcript: string, isFinal = false) => ({length:1, 0:{transcript}, isFinal});
const track = { stop: vi.fn() };
const getUserMedia = vi.fn();
const committed = vi.fn();
const error = vi.fn();
const render = () => { h.cursor = 0; return useVoiceDictation({onFinalTranscript: committed, onError: error}); };
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  h.slots = []; h.cleanups = []; SpeechMock.sessions = []; RecorderMock.sessions = [];
  vi.clearAllMocks();
  pool.current = [{key:'fixture-audio-not-a-real-key', provider:'gemini'}];
  vi.stubGlobal('window', { SpeechRecognition:SpeechMock, setTimeout, clearTimeout, setInterval, clearInterval, cancelAnimationFrame:vi.fn() });
  vi.stubGlobal('navigator',{language:'vi-VN',mediaDevices:{getUserMedia}});
  vi.stubGlobal('MediaRecorder', RecorderMock);
  vi.stubGlobal('FileReader', class {
    result = 'data:audio/webm;base64,AAECAwQ=';
    onload: (() => void) | null = null;
    readAsDataURL() { this.onload?.(); }
  });
});
afterEach(() => {
  h.cleanups.forEach(fn => fn());
  vi.clearAllTimers();
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe('voice session lifecycle at hook boundary', () => {
  it('coalesces duplicate starts and waits for final native transcript on stop', () => {
    const ctx = render(); ctx.start(); ctx.start();
    expect(SpeechMock.sessions).toHaveLength(1);
    const rec = SpeechMock.sessions[0];
    rec.onstart?.();
    rec.onresult?.({resultIndex:0,results:[result('giao hàng')]});
    render().stop();
    expect(render().isStopping).toBe(true);
    expect(committed).not.toHaveBeenCalled();
    rec.onresult?.({resultIndex:0,results:[result('giao hàng đúng giờ',true)]});
    rec.onend?.();
    expect(committed.mock.calls).toEqual([['Giao hàng đúng giờ']]);
    expect(render().isListening).toBe(false);
    expect(render().isStopping).toBe(false);
  });
  it('keeps separately recognized repeated words but ignores repeated events', () => {
    render().start(); const rec = SpeechMock.sessions[0]; rec.onstart?.();
    rec.onresult?.({resultIndex:0,results:[result('kiểm tra',true)]});
    rec.onresult?.({resultIndex:0,results:[result('kiểm tra',true)]});
    rec.onresult?.({resultIndex:1,results:[result('kiểm tra',true),result('kiểm tra',true)]});
    expect(committed.mock.calls).toEqual([['Kiểm tra'],['Kiểm tra']]);
  });
  it('cancel invalidates stale callbacks and scheduled restarts', () => {
    render().start(); const rec = SpeechMock.sessions[0]; rec.onstart?.();
    const late = rec.onresult!;
    rec.onend?.(); render().cancel(); vi.advanceTimersByTime(500);
    late({resultIndex:0,results:[result('không được lưu',true)]});
    expect(SpeechMock.sessions).toHaveLength(1);
    expect(committed).not.toHaveBeenCalled();
  });
  it('bounded reconnect releases microphone and shows actual failure', () => {
    render().start();
    for(let i=0;i<3;i++){ SpeechMock.sessions[i].onend?.();vi.advanceTimersByTime(100); }
    expect(SpeechMock.sessions).toHaveLength(3);
    expect(render().isStarting).toBe(false); expect(error).toHaveBeenCalledTimes(1);
  });
  it('permission pending cancellation stops newly granted stream and never starts recorder', async () => {
    render().setEngine('ai');
    let grant!: (stream: any) => void;
    getUserMedia.mockReturnValueOnce(new Promise(resolve=>{grant=resolve;}));
    render().start(); render().start();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    render().cancel(); grant({getTracks:()=>[track]}); await flush();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(RecorderMock.sessions).toHaveLength(0);
    expect(mockApi.post).not.toHaveBeenCalled();
  });
  it('stopping AI remains busy until recorder event, and cancel prevents uploads', async () => {
    render().setEngine('ai');
    getUserMedia.mockResolvedValueOnce({getTracks:()=>[track]});
    render().start(); await flush();
    const recorder = RecorderMock.sessions[0]; expect(render().isListening).toBe(true);
    recorder.ondataavailable?.({data:new Blob([new Uint8Array(1000)],{type:'audio/webm'})});
    render().stop(); render().start();
    expect(render().isStopping).toBe(true);
    expect(RecorderMock.sessions).toHaveLength(1);
    const late = recorder.onstop!;
    render().cancel(); await late();
    expect(mockApi.post).not.toHaveBeenCalled();
    expect(render().isStopping).toBe(false);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
  it('transcribes one finished AI clip exactly once using a cancellable provider request', async () => {
    render().setEngine('ai');
    getUserMedia.mockResolvedValueOnce({getTracks:()=>[track]});
    render().start();await flush();
    const recorder=RecorderMock.sessions[0];
    recorder.ondataavailable?.({data:new Blob([new Uint8Array(1024)],{type:'audio/webm'})});
    render().stop();
    mockApi.post.mockResolvedValueOnce({data:{success:true,text:'giá 36.900 đ'}});
    await recorder.onstop?.();
    expect(mockApi.post).toHaveBeenCalledTimes(1);
    expect(mockApi.post.mock.calls[0][0]).toBe('/ai/transcribe-audio');
    expect(mockApi.post.mock.calls[0][2].signal).toBeInstanceOf(AbortSignal);
    expect(committed.mock.calls).toEqual([['Giá 36.900 đ']]);
    expect(render().isTranscribingAi).toBe(false);
  });
  it('ignores an AI response that arrives after changing note/cancelling', async () => {
    render().setEngine('ai');
    getUserMedia.mockResolvedValueOnce({getTracks:()=>[track]});
    render().start();await flush();const recorder=RecorderMock.sessions[0];
    recorder.ondataavailable?.({data:new Blob([new Uint8Array(1024)],{type:'audio/webm'})});
    render().stop();let respond!: (value:any)=>void;
    mockApi.post.mockReturnValueOnce(new Promise(resolve=>{respond=resolve;}));
    const pending=recorder.onstop?.();await flush();
    expect(render().isTranscribingAi).toBe(true);const signal=mockApi.post.mock.calls[0][2].signal as AbortSignal;
    render().cancel();expect(signal.aborted).toBe(true);
    respond({data:{success:true,text:'không chèn vào note khác'}});await pending;
    expect(committed).not.toHaveBeenCalled();
  });
  it('permission failure and timeout release the busy state and report useful errors', () => {
    render().start();SpeechMock.sessions[0].onerror?.({error:'not-allowed'});
    expect(render().isStarting).toBe(false);expect(error.mock.calls[0][0]).toContain('quyền micro');
    render().start();vi.advanceTimersByTime(15000);
    expect(render().isStarting).toBe(false);expect(error).toHaveBeenCalledTimes(2);
  });
  it('prevents mode switch mid-session and lets the user choose again after finishing', () => {
    render().start(); SpeechMock.sessions[0].onstart?.();
    render().setEngine('ai'); render().setLang('en-US');
    expect(render().engine).toBe('live');expect(render().lang).toBe('vi-VN');
    render().cancel();render().setLang('auto');
    expect(render().engine).toBe('ai');
    render().setEngine('live');
    expect(render().lang).toBe('vi-VN');expect(render().engine).toBe('live');
  });
});
