import { describe, expect,it } from 'vitest';
import { BOOTH_FILMS, BOOTH_FILM_FAMILIES, applyBoothFilm, boothFilmCss, gradeBoothPalette, getBoothFilmDescription } from './photoBoothFilm';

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
  it('uses the actual export-grade RGB values for lightweight swatches',()=>{
    const colors=['#111111','#efefef','#cf987f','#356aab','#32a060','#ca5642'];
    for(const film of BOOTH_FILMS){
      const raw=new Uint8ClampedArray(colors.flatMap(hex=>[
        Number.parseInt(hex.slice(1,3),16),Number.parseInt(hex.slice(3,5),16),Number.parseInt(hex.slice(5,7),16),255,
      ]));
      applyBoothFilm(raw,film.id);
      expect(gradeBoothPalette(colors,film.id)).toEqual(colors.map((_,i)=>
        `#${[...raw.slice(i*4,i*4+3)].map(value=>value.toString(16).padStart(2,'0')).join('')}`));
      expect(getBoothFilmDescription(film.id).trim()).not.toBe('');
    }
  });
  it('retains distinct neutral highlight steps in camera-inspired profiles',()=>{
    for(const id of ['portrait400','soft','pearl','vivid','vivid100','natureslide','cinema','nighttungsten','journal','finemono','noir'] as const){
      const raw=new Uint8ClampedArray([239,239,239,255,248,248,248,255,255,255,255,255]);
      applyBoothFilm(raw,id);
      const luma=(offset:number)=>.213*raw[offset]+.715*raw[offset+1]+.072*raw[offset+2];
      expect(luma(4)-luma(0),id).toBeGreaterThan(2);
      expect(luma(8)-luma(4),id).toBeGreaterThan(1);
    }
  });
  it('keeps profile distinctions on foliage, sky, skin and split tones',()=>{
    const raw=new Uint8ClampedArray([53,106,171,255,50,160,96,255,207,152,127,255,51,51,51,255,239,239,239,255]);
    const color=(id:typeof BOOTH_FILMS[number]['id'])=>{const pixels=raw.slice();applyBoothFilm(pixels,id);return pixels;};
    const vivid=color('natureslide'),journal=color('journal'),portrait=color('portrait400'),cinema=color('cinema');
    const chroma=(p:Uint8ClampedArray,offset:number)=>Math.max(...p.slice(offset,offset+3))-Math.min(...p.slice(offset,offset+3));
    expect(chroma(vivid,0)-chroma(journal,0)).toBeGreaterThan(25);
    expect(chroma(vivid,4)-chroma(journal,4)).toBeGreaterThan(25);
    expect(Math.abs(portrait[8]-raw[8])).toBeLessThan(12);
    expect(Math.abs(portrait[9]-raw[9])).toBeLessThan(12);
    expect(Math.abs(portrait[10]-raw[10])).toBeLessThan(12);
    expect(cinema[14]-cinema[12]).toBeGreaterThan(4); // cooler shadows
    expect(cinema[16]-cinema[18]).toBeGreaterThan(3); // warmer highlights
  });

});
