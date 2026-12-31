import { describe, expect,it } from 'vitest';
import { BOOTH_FILMS, BOOTH_FILM_FAMILIES, applyBoothFilm, boothFilmCss } from './photoBoothFilm';

describe('original film-inspired profiles',()=>{
  const chart=new Uint8ClampedArray([
    0,0,0,255, 238,238,238,255, 128,128,128,255, 205,154,130,255,
    126,82,64,255, 55,96,160,255, 50,153,92,255, 190,52,40,255,
    248,207,56,255, 20,30,42,255, 100,120,140,0, 76,101,151,128,
  ]);
  it('offers 34 individually distinguishable, named profiles across the requested families',()=>{
    expect(BOOTH_FILMS).toHaveLength(34);
    expect(new Set(BOOTH_FILMS.map(f=>f.id)).size).toBe(34);
    const outputs=BOOTH_FILMS.map(f=>{
      const pixels=chart.slice();applyBoothFilm(pixels,f.id);
      return JSON.stringify([...pixels]);
    });
    expect(new Set(outputs).size).toBe(34);
    expect(new Set(BOOTH_FILMS.map(f=>boothFilmCss(f.id))).size).toBe(34);
    for(const family of BOOTH_FILM_FAMILIES.filter(f=>f.id!=='all'))expect(BOOTH_FILMS.some(f=>f.family===family.id)).toBe(true);
  });
  it('keeps natural identity, transparency and alpha for every look',()=>{
    for(const f of BOOTH_FILMS){
      const p=chart.slice();applyBoothFilm(p,f.id);
      for(let i=3;i<p.length;i+=4)expect(p[i]).toBe(chart[i]);
      expect(p.slice(40,44)).toEqual(chart.slice(40,44));
      if(f.id==='natural')expect(p).toEqual(chart);
    }
  });
  it('keeps ordinary monochrome profiles neutral while creative color shifts actually differ',()=>{
    for(const id of ['mono','streetmono','finemono'] as const){
      const p=chart.slice();applyBoothFilm(p,id);
      for(let i=0;i<p.length;i+=4)if(p[i+3])expect(Math.max(p[i],p[i+1],p[i+2])-Math.min(p[i],p[i+1],p[i+2])).toBeLessThanOrEqual(1);
    }
    const original=chart.slice(),violet=chart.slice(),aqua=chart.slice();
    applyBoothFilm(violet,'violetshift');applyBoothFilm(aqua,'aquashift');
    expect(violet).not.toEqual(original);expect(aqua).not.toEqual(violet);
  });
});
