import { describe, expect, it } from 'vitest';
import { extractTesseractLines, LiveTextProgressChannel, type LiveTextLine } from './liveTextService';
import { buildDarkUiCrop, detectDarkUiRegions, mapDarkUiCropBlocks, mergeRecoveredDarkUiRegion,
  selectWeakDarkUiRegions, type DarkUiRegion } from './localOcrEnhancement';

function pixels(width: number, height: number, rects: DarkUiRegion[]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const r of rects) for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
    const i = (y * width + x) * 4;
    rgba[i] = 15; rgba[i + 1] = 86; rgba[i + 2] = 164;
  }
  return rgba;
}
function line(text: string, x0: number, x1: number, y0 = .135, y1 = .16): LiveTextLine {
  return { text, bbox: { x0, x1, y0, y1 }, words: [{ text, bbox: { x0, x1, y0, y1 }, confidence: 96 }], confidence: 96 };
}
const word = (text: string, x0: number, x1: number, y0 = 25, y1 = 50, confidence = 94) => ({
  text, confidence, bbox: { x0, y0, x1, y1 },
});

describe('progressive local OCR and dense dark UI recovery', () => {
  it('replays the latest raw text to a viewer arriving while prefetch is running, then unsubscribes', () => {
    const channel = new LiveTextProgressChannel<string>();
    const first: string[] = [], later: string[] = [];
    const stop = channel.subscribe(text => first.push(text));
    channel.publish('Lượt đầu');
    channel.subscribe(text => later.push(text));
    expect(later).toEqual(['Lượt đầu']);
    stop();
    channel.publish('Bổ sung');
    expect(first).toEqual(['Lượt đầu']);
    expect(later).toEqual(['Lượt đầu', 'Bổ sung']);
    channel.clear();
    channel.publish('Bản khác');
    expect(later).toEqual(['Lượt đầu', 'Bổ sung']);
  });

  it('a failing UI observer cannot prevent another viewer receiving progress', () => {
    const channel = new LiveTextProgressChannel<string>();
    channel.subscribe(() => { throw new Error('unmounted'); });
    const safe: string[] = [];
    channel.subscribe(value => safe.push(value));
    expect(() => channel.publish('Đã nhận diện')).not.toThrow();
    expect(safe).toEqual(['Đã nhận diện']);
  });

  it('retains a tiny high-confidence contextual hyphen but not a stray icon or masked password dots', () => {
    const blocks = [{ paragraphs: [{ lines: [{ confidence: 95, words: [
      word('Buyo', 30, 100), word('-', 111, 119, 34, 37), word('Gọn', 130, 180),
      word('việc', 190, 240), word('••••', 265, 305, 30, 40), word('|', 710, 711, 25, 80),
    ] }] }] }];
    const result = extractTesseractLines(blocks, 2048, 1280, 0);
    expect(result.map(l => l.text)).toEqual(['Buyo - Gọn việc']);
    expect(result[0].words[1].bbox.y1).toBeCloseTo(37 / 1280);
  });

  it('preserves an actual high-confidence pipe between words but never fabricates one or retains a table border', () => {
    // Raw geometry captured from the production QA image with the vie+eng worker.
    const left = word('128116', 158, 290, 208, 234, 96);
    const pipe = word('|', 307, 311, 207, 243, 97);
    const right = word('Số', 329, 371, 204, 234, 96);
    const extract = (words: ReturnType<typeof word>[]) => extractTesseractLines([{ paragraphs: [{ lines: [{ confidence: 95, words }] }] }], 1200, 600, 0).flatMap(l => l.words.map(w => w.text));
    expect(extract([left, pipe, right])).toEqual(['128116', '|', 'Số']);
    expect(extract([left, right])).toEqual(['128116', 'Số']);
    expect(extract([left, word('|', 307, 311, 180, 260, 99), right])).not.toContain('|');
    expect(extract([left, word('|', 307, 311, 207, 243, 75), right])).not.toContain('|');
    expect(extract([left, pipe])).not.toContain('|');
  });

  it('detects compact dark UI pills, prioritizes weak regions, bounds work to 3, and ignores a large dark document', () => {
    const width = 1000, height = 600;
    const raw = pixels(width, height, [
      {x0:64,y0:64,x1:320,y1:112}, {x0:384,y0:64,x1:640,y1:112},
      {x0:64,y0:128,x1:320,y1:176}, {x0:384,y0:128,x1:640,y1:176},
      {x0:48,y0:260,x1:950,y1:570},
    ]);
    const regions = detectDarkUiRegions(raw,width,height);
    expect(regions.length).toBe(4);
    const strong = line('Tài khoản đã lưu', .08, .24, .12, .15);
    const weak = selectWeakDarkUiRegions(regions,[strong],width,height,0,10);
    expect(weak.length).toBe(3);
    expect(weak.every(r => r.x0 !== 64 || r.y0 !== 64)).toBe(true);
  });

  it('maps cropped raw boxes into full source coordinates before filtering, retaining small diacritics and valid long phrases', () => {
    const region = {x0:120,y0:80,x1:520,y1:128};
    const crop = buildDarkUiCrop(pixels(1000,600,[region]),1000,region);
    const words = [word('Kiểm', 15, 60, 18, 38),word('tra',65,93,18,38),
      word('hàng',98,145,18,38),word('tồn',150,185,18,38),word('kho',190,235,18,38)];
    const raw = [{ paragraphs: [{ lines: [{ confidence: 95, words }] }] }];
    const mapped = mapDarkUiCropBlocks(raw,crop);
    const result = extractTesseractLines(mapped,1000,600,0);
    expect(result.map(l=>l.text)).toEqual(['Kiểm tra hàng tồn kho']);
    expect(result[0].bbox.x0).toBeCloseTo((region.x0 + 6 + 15 - crop.pad)/1000);
    expect(result[0].bbox.y0).toBeCloseTo((region.y0 + 6 + 18 - crop.pad)/600);
    expect(crop.rgba[0]).toBe(255); // white padding, not a dark rectangle artifact
  });

  it('safely extends a fragmented label but rejects conflicting numbers or substantial local text', () => {
    const region = {x0:100,y0:70,x1:500,y1:110};
    const missing = line('Theo d',.11,.16);
    const recovered = line('Theo dõi hóa đơn',.11,.28);
    const outside = line('SKU-001',.60,.70);
    expect(mergeRecoveredDarkUiRegion([missing,outside],[recovered],region,1000,600,0)).toEqual([outside,recovered]);
    const price = line('36.900',.11,.17);
    expect(mergeRecoveredDarkUiRegion([price],[line('Giá 39.900 đồng',.11,.28)],region,1000,600,0)).toEqual([price]);
    const existing = line('Tài khoản',.11,.17);
    expect(mergeRecoveredDarkUiRegion([existing],[line('Dữ liệu khác hẳn',.11,.28)],region,1000,600,0)).toEqual([existing]);
  });

  it('splits a wide dark header into uncovered local labels without replacing verified cells', () => {
    const region = {x0:16,y0:70,x1:984,y1:110};
    const original = line('Mã hàng',.10,.20);
    const extra = line('Số lượng',.50,.60);
    expect(mergeRecoveredDarkUiRegion([original],[line('Mã sai',.10,.20),extra],region,1000,600,0)).toEqual([original,extra]);
  });
});

import { selectFaintUiTiles, buildFaintUiTilePixels, mapFaintTileBlocks, mergeFaintUiLines, type LightUiTile } from './localOcrEnhancement';
import { extractSmartChipsFromText } from './smartChips';

describe('native-resolution faint UI quality recovery', () => {
  it('detects uncovered faint glyph edges, ignores blank/covered tiles and small photos, and limits work', () => {
    const width = 1600, height = 850;
    const rgba = new Uint8ClampedArray(width*height*4).fill(255);
    // Synthetic gray glyph-like vertical strokes spread across one region.
    for (let y=80; y<150;y++) for (let x=80;x<650;x++) {
      if ((x % 8) < 3 && (y % 18) < 12) {
        const i=(y*width+x)*4; rgba[i]=rgba[i+1]=rgba[i+2]=169;
      }
    }
    const tiles=selectFaintUiTiles(rgba,width,height,[]);
    expect(tiles).toHaveLength(1);
    expect(tiles[0].x0).toBe(0);
    const covered=line('Already read',.04,.42,.08,.19);
    expect(selectFaintUiTiles(rgba,width,height,[covered])).toHaveLength(0);
    expect(selectFaintUiTiles(new Uint8ClampedArray(width*height*4).fill(255),width,height,[])).toHaveLength(0);
    expect(selectFaintUiTiles(rgba,900,850,[])).toHaveLength(0);
  });

  it('amplifies muted tiny ink while leaving white background white and does not mutate the source', () => {
    const tile: LightUiTile={x0:0,y0:0,x1:3,y1:1,background:245,score:1};
    const raw=new Uint8ClampedArray([245,245,245,255,170,170,170,255,210,210,210,255]);
    const out=buildFaintUiTilePixels(raw,3,tile);
    expect(out[0]).toBe(255);
    expect(out[4]).toBe(0);
    expect(out[8]).toBeGreaterThan(100);
    expect(raw[4]).toBe(170);
  });

  it('maps independent x/y scale to the original screenshot and rejects words clipped at internal tile seams', () => {
    const tile: LightUiTile={x0:500,y0:200,x1:1000,y1:550,background:245,score:1};
    const raw=[{paragraphs:[{lines:[{words:[
      word('Cập',116,216,116,156),word('nhật',226,346,116,156),
      word('cut',15,70,116,156),word('cut',1014,1040,116,156),
    ]}]}]}];
    const mapped=mapFaintTileBlocks(raw,{tile,sourceWidth:1600,sourceHeight:900,scaledWidth:1000,scaledHeight:700,pad:16},800,450,16);
    const lines=extractTesseractLines(mapped,800,450,16);
    expect(lines.map(l=>l.text)).toEqual(['Cập nhật']);
    expect(lines[0].bbox.x0).toBeCloseTo(550/1600);
    expect(lines[0].bbox.y0).toBeCloseTo(250/900);
  });

  it('retains exact existing numeric identifiers and only fills disjoint high-confidence spaces', () => {
    const amount=line('7.500',.1,.2);
    const conflicting=line('17.500 đồng',.08,.25);
    const recovered=line('Hôm nay',.5,.7);
    expect(mergeFaintUiLines([amount],[conflicting,recovered])).toEqual([amount,recovered]);
    const low={...line('Noise',.75,.8),confidence:40};
    expect(mergeFaintUiLines([amount],[low])).toEqual([amount]);
    const wrong=line('Tài khoản',.1,.2);
    expect(mergeFaintUiLines([wrong],[line('Thông báo',.1,.2)])).toEqual([wrong]);
  });

  it('does not turn OCR snapshot/tax/order numbers, cross-line fragments, or repaired letters into call actions', () => {
    const ocr={unverifiedOcr:true};
    const text=[
      'Mã đơn: 0912345678','0912345678','Mã vạch 0912345678',
      'SĐT: 0941234567','SĐT: O9O9 l23 456',
      'SĐT: 0909','123 456','MST: 0312345678',
      'ID-0987654321','Số điện thoại: (+84) 912 345 679',
    ].join('\n');
    const actual=extractSmartChipsFromText(text,ocr).filter(c=>c.type==='phone').map(c=>c.value);
    expect(actual).toEqual(['0941234567','0912345679']);
    expect(extractSmartChipsFromText('0912345678').some(c=>c.type==='phone')).toBe(true);
  });
});

describe('measured missing currency glyph completion', () => {
  it('recovers physically measured clipped 17.500 đ, not a conflicting/unaligned amount or similar identifier', () => {
    const amount=(text:string,x0:number,x1:number):LiveTextLine=>({
      text: text+' đ',
      bbox:{x0,x1:.89,y0:.676,y1:.687},
      words:[
        {text,bbox:{x0,x1,y0:.677,y1:.685},confidence:93},
        {text:'đ',bbox:{x0:.885,y0:.677,x1:.89,y1:.685},confidence:93},
      ],confidence:93,
    });
    const old=amount('7.500',.8645,.8822);
    const actual=amount('17.500',.8601,.8824);
    expect(mergeFaintUiLines([old],[actual])).toEqual([actual]);
    expect(mergeFaintUiLines([old],[amount('17.500',.8644,.8824)])).toEqual([old]);
    expect(mergeFaintUiLines([old],[amount('18.500',.8601,.8824)])).toEqual([old]);
    const id=line('0912345678',.8645,.8822), wrong=line('10912345678',.8601,.8824);
    expect(mergeFaintUiLines([id],[wrong])).toEqual([id]);
  });
});

import { extractOcrSmartChips } from './smartChips';

it('requires confidence for actionable OCR telephone digits; raw recognized text remains untouched', () => {
  const text='SĐT: 0941234567';
  const entry={text,confidence:96,words:[{text:'SĐT:',confidence:94},{text:'0941234567',confidence:40}]};
  expect(extractOcrSmartChips(text,[entry])).toEqual([]);
  expect(extractOcrSmartChips(text,[{...entry,words:[entry.words[0],{text:'0941234567',confidence:96}]}])
    .map(c=>c.value)).toEqual(['0941234567']);
});

import { selectShortWordRegions, mergeAgreedShortWord } from './localOcrEnhancement';

describe('native small Vietnamese word rescue', () => {
  const small = (text: string, x0=.1, y0=.2, x1=.116, y1=.217, confidence=96): LiveTextLine => {
    const bbox={x0,y0,x1,y1};
    return {text,bbox,words:[{text,bbox,confidence}],confidence};
  };

  it('selects isolated tiny alphabetic cells, excluding numeric ID/amounts, neighbors, paragraphs and large words', () => {
    const a=small('Họp');
    const adjacent=small('Bánh',.2,.2,.22,.217);
    const neighbor=small('Sữa',.2205,.2,.24,.217);
    const amount=small('17.500',.5,.2,.53,.217);
    const identifier=small('SKU-0109',.6,.2,.65,.217);
    const large=small('Họp',.1,.5,.14,.56);
    const paragraph={...small('Ghi chú',.7,.4,.75,.417),words:[...small('Ghi',.7,.4,.72,.417).words,...small('chú',.73,.4,.75,.417).words]};
    const fragment=small('Ghi',.7,.6,.72,.617), neighboringFragment=small('chú',.724,.6,.745,.617);
    const selected=selectShortWordRegions([a,adjacent,neighbor,amount,identifier,large,paragraph,fragment,neighboringFragment],2200,900);
    expect(selected.map(r=>r.lineIndex)).toEqual([0]);
    expect(selected[0].x0).toBeLessThan(a.bbox.x0*2200);
    expect(selected[0].y0).toBeLessThan(a.bbox.y0*900);
    const separated=Array.from({length:50},(_,i)=>small('Hộp',.02+(i%10)*.095,.02+Math.floor(i/10)*.18,
      .036+(i%10)*.095,.037+Math.floor(i/10)*.18));
    expect(selectShortWordRegions(separated,2200,900,100)).toHaveLength(32);
  });

  it('corrects a measured omitted mark only when both rereads agree at high confidence', () => {
    const wrong=small('Họp',.1,.2,.116,.217);
    const r1=small('Hộp',.1,.197,.116,.217);
    const r2=small('Hộp',.1,.198,.116,.217);
    const corrected=mergeAgreedShortWord(wrong,r1,r2);
    expect(corrected.text).toBe('Hộp');
    expect(corrected.bbox.y0).toBe(.197);
    expect(corrected.words[0].bbox).toEqual(corrected.bbox);
    expect(mergeAgreedShortWord(wrong,r1,small('Họp'))).toBe(wrong);
    expect(mergeAgreedShortWord(wrong,r1,small('Hộp',.1,.198,.116,.217,90))).toBe(wrong);
    expect(mergeAgreedShortWord(wrong,r1,small('Hộp',.4,.4,.416,.417))).toBe(wrong);
    expect(mergeAgreedShortWord(wrong,small('Học'),small('Học'))).toBe(wrong);
  });

  it('keeps verified minimal pairs and punctuation; never transforms dollars, phones or SKUs', () => {
    for (const text of ['Họp','Hộp','Hợp','Hóp','Hốp','Sữa','Sửa','Đề','Dé','Mơ','Mờ']) {
      const original=small(text);
      expect(mergeAgreedShortWord(original,small(text),small(text))).toBe(original);
    }
    const original=small('Hop.');
    expect(mergeAgreedShortWord(original,small('Hộp'),small('Hộp')).text).toBe('Hộp.');
    for(const text of ['0912345678','SKU-0109','17.500']){
      const old=small(text);expect(mergeAgreedShortWord(old,small('Hộp'),small('Hộp'))).toBe(old);
    }
  });
});
