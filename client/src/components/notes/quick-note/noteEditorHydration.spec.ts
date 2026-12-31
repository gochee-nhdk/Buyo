import { describe, expect, it, vi } from 'vitest';
import type { NoteImageAttachment } from '@/types/workspace';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { NOTE_HYDRATION_CACHE_MAX_CHARS, NoteEditorHydrationCache, mountPreparedNoteHtml } from './noteEditorHydration';

const image = (id:string,url:string):NoteImageAttachment => ({id,url,name:'same.png',createdAt:'2026-12-31'});
describe('exact per-window note hydration',()=>{
  it('reuses the same heavy text/image record across mode returns and normalized HTML',()=>{
    const normalize=vi.fn((source:string)=>`<p>${source}</p>`);
    const cache=new NoteEditorHydrationCache(normalize);
    const source='a'.repeat(200_000),images=[image('x','data:image/png;base64,AAAA')];
    const html=cache.prepare('note-a',source,images);
    expect(cache.prepare('note-a',source,images.map(i=>({...i})))).toBe(html);
    expect(cache.prepare('note-a',html,images)).toBe(html);
    expect(normalize).toHaveBeenCalledTimes(1);
  });
  it('rejects equal-length changed content, attachment identity, URL and owner',()=>{
    const normalize=vi.fn((source:string)=>source);
    const cache=new NoteEditorHydrationCache(normalize);
    const images=[image('x','AAAA')];
    cache.prepare('a','aaaa',images);
    cache.prepare('a','bbbb',images);
    cache.prepare('a','bbbb',[image('y','AAAA')]);
    cache.prepare('a','bbbb',[image('y','BBBB')]);
    cache.prepare('b','bbbb',[image('y','BBBB')]);
    expect(normalize).toHaveBeenCalledTimes(5);
  });
  it('never retains protected inputs and clears cached data when closed or locked',()=>{
    const normalize=vi.fn((source:string)=>source);
    const cache=new NoteEditorHydrationCache(normalize);
    cache.prepare('a','safe'); cache.prepare('a','safe');
    cache.prepare('b','protected',[],false);cache.prepare('b','protected',[],false);
    cache.prepare('a','safe');cache.clear();cache.prepare('a','safe');
    expect(normalize).toHaveBeenCalledTimes(5);
  });
  it('sanitizes before the branded mount boundary on cold and warm paths even if normalization introduces unsafe HTML',()=>{
    const normalize=vi.fn(()=>'<img src="x" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">safe</a>');
    const cache=new NoteEditorHydrationCache(normalize);
    const target={innerHTML:''} as HTMLElement;
    const cold=cache.prepare('note','source');
    mountPreparedNoteHtml(target,cold);
    expect(target.innerHTML).not.toMatch(/onerror|<script|javascript:/i);
    const warm=cache.prepare('note','source');
    mountPreparedNoteHtml(target,warm);
    expect(target.innerHTML).toEqual(cold);
    expect(normalize).toHaveBeenCalledTimes(1);
  });
  it('retains only browser-recognized nonexecutable image decode hints',()=>{
    const allowed=sanitizeNoteHTML('<img src="https://example.com/a.png" loading="lazy" decoding="async">');
    expect(allowed).toContain('loading="lazy"');expect(allowed).toContain('decoding="async"');
    const rejected=sanitizeNoteHTML('<img src="https://example.com/a.png" loading="javascript:alert(1)" decoding="bad" onerror="alert(1)">');
    expect(rejected).not.toContain('loading=');expect(rejected).not.toContain('decoding=');expect(rejected).not.toContain('onerror');
  });
  it('bounds retained source and rendered content, including exceptionally large notes',()=>{
    const normalize=vi.fn((source:string)=>source);
    const cache=new NoteEditorHydrationCache(normalize);
    const source='a'.repeat(NOTE_HYDRATION_CACHE_MAX_CHARS/2+1);
    cache.prepare('a',source);cache.prepare('a',source);
    expect(normalize).toHaveBeenCalledTimes(2);
  });
});
