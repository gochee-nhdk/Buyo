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
