import { describe, it, expect } from 'vitest';
import {
  buildLiveTextCacheKey,
  computeSpatialTiles,
  computeSpatialTileCrop,
  mergeTiledGeminiBlocks,
  mergeOcrGapFill,
  splitWordsIntoLineSegments,
  type LiveTextResult,
} from './liveTextService';
import {
  buildCtcAlignedWords,
  decodeCtcGreedy,
  isSafeOcrPolish,
  mergeRefinedTextPreservingBoxes,
  shouldPolishOcrLine,
  needsVietnameseDiacriticPolish,
  supportsVietnameseOcrAlphabet,
} from './neuralOcrPostprocess';
import { neuralForegroundBudget, NEURAL_VIETNAMESE_MODEL_READY } from './neuralOcrClient';

describe('Live Text dense Vietnamese screenshot regression', () => {
  it('does not reuse old OCR text or coordinates for a same-length edit outside the former hash sample', () => {
    const source = 'data:image/png;base64,' + 'A'.repeat(12_000);
    const edited = source.slice(0, 3000) + 'B' + source.slice(3001);
    expect(source.length).toBe(edited.length);
    expect(buildLiveTextCacheKey('a', source)).not.toBe(buildLiveTextCacheKey('a', edited));
    expect(buildLiveTextCacheKey('a', source)).toBe(buildLiveTextCacheKey('b', source));
  });

  it('crops from original high-resolution pixels and covers all rows and columns at the actual rational boundaries', () => {
    for (const [width, height] of [[3841, 2161], [2811, 900], [1081, 2801], [2561, 1441]]) {
      const crops = computeSpatialTiles(width, height).map(tile => computeSpatialTileCrop(tile, width, height, 1600));
      expect(crops.length).toBeGreaterThan(1);
      expect(crops.every(c => Math.max(c.width, c.height) <= 1600)).toBe(true);
      // Cover every sampled source location, not only a globally downscaled preview.
      for (let x = 0; x < width; x += 37) {
        for (let y = 0; y < height; y += 29) {
          expect(crops.some(c => x >= c.sx && x < c.sx + c.sw && y >= c.sy && y < c.sy + c.sh)).toBe(true);
        }
      }
      expect(crops[0].sw < width || crops[0].sh < height).toBe(true);
      const crop = crops[crops.length - 1];
      expect(crop.tile.xEnd).toBe((crop.sx + crop.sw) / width);
      expect(crop.tile.yEnd).toBe((crop.sy + crop.sh) / height);
    }
  });

  it('maps a dense second-column Vietnamese label from source crop back to its own box', () => {
    const crop = computeSpatialTileCrop(computeSpatialTiles(3841, 2161)[3], 3841, 2161, 1600);
    const [result] = mergeTiledGeminiBlocks([{ tile: crop.tile, blocks: [
      { text: 'Danh sách cửa hàng', box: [200, 100, 250, 500] },
    ] }]);
    expect(result.text).toBe('Danh sách cửa hàng');
    expect(result.box[1]).toBe(Math.round((crop.tile.xStart + 0.1 * (crop.tile.xEnd - crop.tile.xStart)) * 1000));
    expect(result.box[0]).toBe(Math.round((crop.tile.yStart + 0.2 * (crop.tile.yEnd - crop.tile.yStart)) * 1000));
    expect(result.box[1]).toBeGreaterThan(460);
  });

  it('ignores CTC emissions from the padded portion of a variable-width batch', () => {
    const dict = ['Đ', 'ã', ' ', 'l', 'ư', 'u', 'X'];
    const seq = [1, 2, 3, 4, 5, 6, 0, 7, 0, 7, 0, 7];
    const logits = new Float32Array(seq.length * 8);
    seq.forEach((index, t) => { logits[t * 8 + index] = 0.95; });
    const result = decodeCtcGreedy(logits, seq.length, 8, dict, 0.5);
    expect(result.text).toBe('Đã lưu');
    expect(result.tokens.every(t => t.endStep <= 6)).toBe(true);
    const crop = { x0: 0.11, y0: 0.30, x1: 0.41, y1: 0.33 };
    const words = buildCtcAlignedWords(crop, result, 0.5);
    expect(words.map(w => w.text)).toEqual(['Đã', 'lưu']);
    expect(words[0].bbox.x0).toBeCloseTo(0.11);
    expect(words[1].bbox.x1).toBeCloseTo(0.41);
  });

  it('protects SKUs, numeric prices, URLs, and source boxes against AI hallucination', () => {
    const bbox = { x0: 0.11, y0: 0.2, x1: 0.7, y1: 0.25 };
    const source = 'Them Tai khoan SKU-01 36.900';
    const raw: LiveTextResult = {
      lines: [{ text: source, bbox, confidence: 70, words: source.split(' ').map((text, i) => ({
        text, bbox: { ...bbox, x0: 0.11 + i * 0.1, x1: 0.19 + i * 0.1 },
      })) }],
      fullText: source, refined: false, updatedAt: 1, bboxCalibrated: false,
    };
    const allowed = mergeRefinedTextPreservingBoxes(raw, ['Thêm Tài khoản SKU-01 36.900']);
    expect(allowed.fullText).toBe('Thêm Tài khoản SKU-01 36.900');
    expect(allowed.bboxCalibrated).toBe(false);
    expect(allowed.lines[0].words[2].bbox).toEqual(raw.lines[0].words[2].bbox);
    for (const incorrect of ['Thêm Tài khoản SKU-01 39.900', 'Thêm Tài khoản SKU-02 36.900', 'Thêm Tài khoản mới SKU-01 36.900', 'Thêm khoản SKU-01 36.900']) {
      expect(mergeRefinedTextPreservingBoxes(raw, [incorrect]).fullText).toBe(source);
    }
    expect(isSafeOcrPolish('test@example.com', 'Test@example.com')).toBe(false);
  });

  it('requires the complete Vietnamese alphabet before enabling neural inference', () => {
    expect(NEURAL_VIETNAMESE_MODEL_READY).toBe(false);
    expect(supportsVietnameseOcrAlphabet(['a', 'b', 'c', 'â', 'đ'])).toBe(false);
    const alphabet = 'aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệiìíỉĩịoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữựyỳýỷỹỵđ';
    expect(supportsVietnameseOcrAlphabet([...alphabet, ...alphabet.toUpperCase()])).toBe(true);
  });

  it('separates columns at their real pixel gap and preserves local boxes during AI gap-fill', () => {
    const words = [
      { text: 'Tài', bbox: { x0: 0.10, x1: 0.12, y0: 0.10, y1: 0.113 } },
      { text: 'khoản', bbox: { x0: 0.123, x1: 0.16, y0: 0.10, y1: 0.113 } },
      { text: 'Nhập', bbox: { x0: 0.186, x1: 0.215, y0: 0.10, y1: 0.113 } },
    ];
    expect(splitWordsIntoLineSegments(words, 1920 / 1080).map(s => s.map(w => w.text).join(' '))).toEqual(['Tài khoản', 'Nhập']);
    const line = { text: 'Tài khoản', bbox: { x0: 0.10, x1: 0.16, y0: 0.10, y1: 0.113 }, words: words.slice(0, 2) };
    const hallucinated = { text: 'Sai nội dung', bbox: { ...line.bbox }, words: [] };
    const added = { text: 'Nhập', bbox: words[2].bbox, words: [words[2]] };
    expect(mergeOcrGapFill([line], [hallucinated, added])).toEqual([line, added]);
  });

  it('skips AI work on high-confidence or numeric-only text, keeps plausible uncertain Vietnamese', () => {
    const bbox = { x0: 0, y0: 0, x1: 0.5, y1: 0.1 };
    const lines = [
      { text: 'Đã lưu', bbox, confidence: 97, words: [] },
      { text: 'Workspace', bbox, confidence: 99, words: [] },
      { text: '36.900', bbox, confidence: 65, words: [] },
    ];
    expect(needsVietnameseDiacriticPolish(lines)).toBe(false);
    expect(shouldPolishOcrLine({ text: 'Them Tai khoan', bbox, confidence: 72, words: [] })).toBe(true);
    expect(neuralForegroundBudget(false)).toBeLessThan(neuralForegroundBudget(true));
  });
});
