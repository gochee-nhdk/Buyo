import type { LiveTextLine } from './liveTextService';

export interface DarkUiRegion {
  x0: number; y0: number; x1: number; y1: number;
}
export interface DarkUiCrop {
  region: DarkUiRegion;
  rgba: Uint8ClampedArray;
  width: number; height: number; pad: number;
}

/** Find compact, uniformly dark, wide UI-shaped regions. Sparse grid samples
 * avoid a full-image connected-component flood fill and skip photos/large
 * document backgrounds. Regions are in the exact OCR source pixel space. */
export function detectDarkUiRegions(rgba: Uint8ClampedArray, width: number, height: number, pad = 0): DarkUiRegion[] {
  if (width < 64 || height < 64 || rgba.length < width * height * 4) return [];
  const cell = 8;
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const dark = new Uint8Array(cols * rows);
  const luma = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
  };
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let count = 0, samples = 0;
      for (const dy of [1, 4, 7]) for (const dx of [1, 4, 7]) {
        const x = gx * cell + dx, y = gy * cell + dy;
        if (x < pad || y < pad || x >= width - pad || y >= height - pad) continue;
        samples++;
        if (luma(x, y) < 135) count++;
      }
      if (samples >= 4 && count / samples >= 0.66) dark[gy * cols + gx] = 1;
    }
  }
  const queue = new Int32Array(dark.length);
  const regions: DarkUiRegion[] = [];
  for (let index = 0; index < dark.length; index++) {
    if (!dark[index]) continue;
    let head = 0, tail = 0, minX = cols, maxX = 0, minY = rows, maxY = 0;
    dark[index] = 0;
    queue[tail++] = index;
    while (head < tail) {
      const current = queue[head++];
      const x = current % cols, y = Math.floor(current / cols);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (const n of [x > 0 ? current - 1 : -1, x + 1 < cols ? current + 1 : -1, y > 0 ? current - cols : -1, y + 1 < rows ? current + cols : -1]) {
        if (n >= 0 && dark[n]) { dark[n] = 0; queue[tail++] = n; }
      }
    }
    const w = (maxX - minX + 1) * cell, h = (maxY - minY + 1) * cell;
    const fill = tail / ((maxX - minX + 1) * (maxY - minY + 1));
    const compact = w <= Math.min(650, width * 0.48);
    const horizontalStrip = w >= width * 0.6 && w <= 2200;
    if (w < 40 || h < 24 || (!compact && !horizontalStrip) || h > 100 || w / h < 2.2 || fill < 0.55) continue;
    regions.push({ x0: Math.max(pad, minX * cell), y0: Math.max(pad, minY * cell),
      x1: Math.min(width - pad, (maxX + 1) * cell), y1: Math.min(height - pad, (maxY + 1) * cell) });
  }
  return regions.slice(0, 100);
}

function insideRegion(region: DarkUiRegion, line: LiveTextLine, width: number, height: number, pad: number): boolean {
  const cx = (line.bbox.x0 + line.bbox.x1) / 2 * width + pad;
  const cy = (line.bbox.y0 + line.bbox.y1) / 2 * height + pad;
  return cx >= region.x0 && cx <= region.x1 && cy >= region.y0 && cy <= region.y1;
}

/** Only re-read small regions where the general OCR produced no substantial
 * line, keeping the extra work bounded even on hundreds of UI elements. */
export function selectWeakDarkUiRegions(regions: readonly DarkUiRegion[], lines: readonly LiveTextLine[],
  width: number, height: number, pad: number, limit = 3): DarkUiRegion[] {
  return regions.map(region => {
    const found = lines.filter(line => insideRegion(region, line, width, height, pad));
    const coverage = found.reduce((best, line) => Math.max(best, (line.bbox.x1 - line.bbox.x0) * width /
      Math.max(1, region.x1 - region.x0) * ((line.confidence ?? 50) >= 75 ? 1 : 0.65)), 0);
    return { region, coverage };
  }).filter(item => item.coverage < 0.32)
    .sort((a, b) => (a.coverage + (a.region.x1 - a.region.x0 > 650 ? .35 : 0)) - (b.coverage + (b.region.x1 - b.region.x0 > 650 ? .35 : 0))).slice(0, Math.max(0, Math.min(3, limit))).map(item => item.region);
}

/** Crop off pill borders/rounded corners and convert light glyphs on dark
 * backgrounds to dark ink on white. Retain exact crop origin for bbox mapping. */
export function buildDarkUiCrop(source: Uint8ClampedArray, stride: number, region: DarkUiRegion): DarkUiCrop {
  const inset = 6, pad = 12;
  const inner = { x0: region.x0 + inset, y0: region.y0 + inset, x1: region.x1 - inset, y1: region.y1 - inset };
  const width = inner.x1 - inner.x0 + pad * 2, height = inner.y1 - inner.y0 + pad * 2;
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);
  for (let y = inner.y0; y < inner.y1; y++) for (let x = inner.x0; x < inner.x1; x++) {
    const input = (y * stride + x) * 4;
    const luma = source[input] * 0.299 + source[input + 1] * 0.587 + source[input + 2] * 0.114;
    const out = ((y - inner.y0 + pad) * width + x - inner.x0 + pad) * 4;
    const ink = 255 - Math.max(0, Math.min(255, (luma - 135) * 2.6));
    rgba[out] = rgba[out + 1] = rgba[out + 2] = ink;
  }
  return { region: inner, rgba, width, height, pad };
}

export type TesseractWordLike = { text?: string; confidence?: number; bbox?: { x0: number; y0: number; x1: number; y1: number } };
export type TesseractBlockLike = { paragraphs?: Array<{ lines?: Array<{ confidence?: number; words?: TesseractWordLike[] }> }> };

/** Map actual local worker word pixels before validation. A valid line occupies
 * most of a small crop, so filtering against crop-relative area would
 * incorrectly reject clear, high-confidence recovered Vietnamese sentences. */
export function mapDarkUiCropBlocks(blocks: readonly TesseractBlockLike[], crop: DarkUiCrop): TesseractBlockLike[] {
  const xOffset = crop.region.x0 - crop.pad, yOffset = crop.region.y0 - crop.pad;
  return blocks.map(block => ({ paragraphs: block.paragraphs?.map(paragraph => ({
    lines: paragraph.lines?.map(line => ({
      ...line, words: line.words?.map(word => {
        if (!word.bbox) return word;
        const box = word.bbox;
        return { ...word, bbox: {
          x0: Math.max(crop.region.x0, Math.min(crop.region.x1, box.x0 + xOffset)),
          x1: Math.max(crop.region.x0, Math.min(crop.region.x1, box.x1 + xOffset)),
          y0: Math.max(crop.region.y0, Math.min(crop.region.y1, box.y0 + yOffset)),
          y1: Math.max(crop.region.y0, Math.min(crop.region.y1, box.y1 + yOffset)),
        } };
      }),
    })),
  })) }));
}

const comparable = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A local crop may recover a larger string from the same region, but may
 * never replace a conflicting substantial label, SKU, amount or date. */
export function mergeRecoveredDarkUiRegion(base: readonly LiveTextLine[], recovered: readonly LiveTextLine[],
  region: DarkUiRegion, width: number, height: number, pad: number): LiveTextLine[] {
  const candidates = recovered.filter(line => (line.confidence ?? 0) >= 82 && comparable(line.text).length >= 4);
  if (candidates.length !== 1) {
    // A full-width dark header/footer can contain several columns. Add only
    // spatially uncovered high-confidence lines; never rewrite old cells.
    const kept = [...base];
    for (const candidate of candidates) {
      const area = (candidate.bbox.x1 - candidate.bbox.x0) * (candidate.bbox.y1 - candidate.bbox.y0);
      if (!kept.some(existing => {
        const other = (existing.bbox.x1 - existing.bbox.x0) * (existing.bbox.y1 - existing.bbox.y0);
        const ix = Math.max(0, Math.min(candidate.bbox.x1, existing.bbox.x1) - Math.max(candidate.bbox.x0, existing.bbox.x0));
        const iy = Math.max(0, Math.min(candidate.bbox.y1, existing.bbox.y1) - Math.max(candidate.bbox.y0, existing.bbox.y0));
        return ix * iy / Math.max(1e-8, Math.min(area, other)) >= .25;
      })) kept.push(candidate);
    }
    return kept;
  }
  const better = candidates[0];
  const old = base.filter(line => insideRegion(region, line, width, height, pad));
  const candidateText = comparable(better.text);
  const oldLength = old.reduce((best, line) => Math.max(best, comparable(line.text).length), 0);
  if (old.length && candidateText.length < oldLength + 3) return [...base];
  for (const line of old) {
    const t = comparable(line.text);
    // Keep existing substantial text and all digit sequences invariant.
    if (/\d/.test(line.text) && !better.text.includes(line.text.trim())) return [...base];
    if (t.length >= 4 && !candidateText.includes(t)) return [...base];
  }
  return [...base.filter(line => !old.includes(line)), better];
}

export interface LightUiTile extends DarkUiRegion {
  background: number;
  score: number;
}

/** Rank bright screenshot tiles by faint edge evidence not covered by OCR.
 * Keep original pixel coordinates; a coarse coverage mask bounds work even
 * on many-column screenshots. Dark/photo-heavy tiles stay on the base pass. */
export function selectFaintUiTiles(rgba: Uint8ClampedArray, width: number, height: number,
  lines: readonly LiveTextLine[], limit = 6): LightUiTile[] {
  if (Math.max(width, height) < 1400 || rgba.length < width * height * 4) return [];
  const step = 4, cols = Math.ceil(width / step), rows = Math.ceil(height / step);
  const covered = new Uint8Array(cols * rows);
  for (const line of lines) for (const word of line.words ?? []) {
    const b = word.bbox;
    for (let y = Math.max(0, Math.floor(b.y0 * height / step) - 1); y < Math.min(rows, Math.ceil(b.y1 * height / step) + 1); y++) {
      covered.fill(1, y * cols + Math.max(0, Math.floor(b.x0 * width / step) - 1),
        y * cols + Math.min(cols, Math.ceil(b.x1 * width / step) + 1));
    }
  }
  const read = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return Math.round(rgba[i] * .299 + rgba[i + 1] * .587 + rgba[i + 2] * .114);
  };
  const xCount = Math.min(4, Math.ceil(width / 920)), yCount = Math.min(4, Math.ceil(height / 750));
  const result: LightUiTile[] = [];
  for (let iy = 0; iy < yCount; iy++) for (let ix = 0; ix < xCount; ix++) {
    const x0 = Math.max(0, Math.floor(ix * width / xCount) - 48);
    const x1 = Math.min(width, Math.ceil((ix + 1) * width / xCount) + 48);
    const y0 = Math.max(0, Math.floor(iy * height / yCount) - 48);
    const y1 = Math.min(height, Math.ceil((iy + 1) * height / yCount) + 48);
    const histogram = new Uint32Array(256);
    let total = 0, bright = 0;
    for (let y = y0 + 2; y < y1 - 2; y += step) for (let x = x0 + 2; x < x1 - 2; x += step) {
      const v = read(x, y);
      histogram[v]++; total++; if (v >= 218) bright++;
    }
    if (!total || bright / total < .78) continue;
    let cumulative = 0, background = 255;
    for (let v = 0; v < 256; v++) {
      cumulative += histogram[v];
      if (cumulative >= total * .75) { background = v; break; }
    }
    let faint = 0, uncovered = 0;
    for (let y = y0 + 2; y < y1 - 2; y += step) for (let x = x0 + 2; x < x1 - 2; x += step) {
      const v = read(x, y);
      if (v < 105 || v > background - 18) continue;
      const neighbor = Math.max(read(x - 2, y), read(x + 2, y), read(x, y - 2), read(x, y + 2));
      if (neighbor < background - 12 || neighbor - v < 24) continue;
      faint++;
      if (!covered[Math.floor(y / step) * cols + Math.floor(x / step)]) uncovered++;
    }
    // Faint edges alone may be an already correctly recognized gray label.
    // Require independent evidence of unrecognized pixels, not just image size.
    if (uncovered >= 24 && uncovered / total >= .00055 && uncovered / Math.max(1, faint) >= .12) {
      result.push({ x0, y0, x1, y1, background, score: uncovered / Math.sqrt(total) });
    }
  }
  return result.sort((a, b) => b.score - a.score).slice(0, Math.min(6, limit));
}

/** Fixed bounded contrast stretch relative to measured bright background.
 * Rendering first to original-size canvas preserves faint antialiased glyphs;
 * scaled output is separately produced for recognition. */
export function buildFaintUiTilePixels(rgba: Uint8ClampedArray, stride: number, tile: LightUiTile): Uint8ClampedArray {
  const width = tile.x1 - tile.x0, height = tile.y1 - tile.y0;
  const out = new Uint8ClampedArray(width * height * 4);
  const black = tile.background - 60, white = tile.background - 15;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = ((y + tile.y0) * stride + x + tile.x0) * 4, j = (y * width + x) * 4;
    const lum = rgba[i] * .299 + rgba[i + 1] * .587 + rgba[i + 2] * .114;
    const ink = Math.max(0, Math.min(255, (lum - black) * 255 / (white - black)));
    out[j] = out[j + 1] = out[j + 2] = ink; out[j + 3] = 255;
  }
  return out;
}

export interface FaintTileGeometry {
  tile: LightUiTile;
  sourceWidth: number; sourceHeight: number;
  scaledWidth: number; scaledHeight: number; pad: number;
}

/** Exact independent X/Y scaling through the native-pixel tile to the base
 * OCR canvas; discard words cut by artificial crop boundaries. */
export function mapFaintTileBlocks(blocks: readonly TesseractBlockLike[], g: FaintTileGeometry,
  normWidth: number, normHeight: number, normPad: number): TesseractBlockLike[] {
  const { tile, scaledWidth, scaledHeight, pad, sourceWidth, sourceHeight } = g;
  const sx = (tile.x1 - tile.x0) / scaledWidth, sy = (tile.y1 - tile.y0) / scaledHeight;
  return blocks.map(block => ({ paragraphs: block.paragraphs?.map(paragraph => ({
    lines: paragraph.lines?.map(line => ({
      ...line, words: line.words?.filter(word => {
        const b = word.bbox;
        if (!b) return false;
        const margin = 4;
        return !(tile.x0 > 0 && b.x0 <= pad + margin || tile.y0 > 0 && b.y0 <= pad + margin ||
          tile.x1 < sourceWidth && b.x1 >= pad + scaledWidth - margin ||
          tile.y1 < sourceHeight && b.y1 >= pad + scaledHeight - margin);
      }).map(word => {
        const b = word.bbox!;
        const x = (v: number) => (tile.x0 + Math.max(0, Math.min(scaledWidth, v - pad)) * sx) / sourceWidth * normWidth + normPad;
        const y = (v: number) => (tile.y0 + Math.max(0, Math.min(scaledHeight, v - pad)) * sy) / sourceHeight * normHeight + normPad;
        return { ...word, bbox: { x0: x(b.x0), x1: x(b.x1), y0: y(b.y0), y1: y(b.y1) } };
      }),
    })),
  })) }));
}

function overlapAreaRatio(a: LiveTextLine['bbox'], b: LiveTextLine['bbox']): number {
  const inter = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) *
    Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return inter / Math.max(1e-8, Math.min((a.x1-a.x0)*(a.y1-a.y0), (b.x1-b.x0)*(b.y1-b.y0)));
}

/** Only repair a missing leading glyph of a grouped monetary amount when
 * the OCR suffix, currency, measured right edge and baseline agree. This is
 * not digit substitution or identifier normalization. Never apply to an
 * unlabelled number, phone, barcode, date, SKU or conflicting amount. */
function isMeasuredCurrencyPrefixCompletion(old: LiveTextLine, cand: LiveTextLine): boolean {
  const parse = (s: string) => /^(\d{1,3}(?:[.,]\d{3})+)\s+(đ|₫|VND|VNĐ)$/iu.exec(s.trim());
  const o = parse(old.text), c = parse(cand.text);
  if (!o || !c || o[2] !== c[2] || !c[1].endsWith(o[1]) ||
      (cand.confidence ?? 0) < 92 || (old.confidence ?? 0) < 85) return false;
  const extra = c[1].slice(0, c[1].length - o[1].length);
  if (!/^\d{1,2}$/.test(extra) || old.words.length !== 2 || cand.words.length !== 2) return false;
  const ow = old.words[0], cw = cand.words[0];
  if (ow.text !== o[1] || cw.text !== c[1] || (cw.confidence ?? 0) < 92) return false;
  const glyphWidth = (ow.bbox.x1 - ow.bbox.x0) / o[1].length;
  const extension = ow.bbox.x0 - cw.bbox.x0;
  if (glyphWidth <= 0 || extension < glyphWidth * extra.length * .65 ||
      extension > glyphWidth * extra.length * 1.85 ||
      Math.abs(cw.bbox.x1 - ow.bbox.x1) > glyphWidth * .6) return false;
  const height = ow.bbox.y1 - ow.bbox.y0;
  const yOverlap = Math.min(cw.bbox.y1, ow.bbox.y1) - Math.max(cw.bbox.y0, ow.bbox.y0);
  return height > 0 && yOverlap >= height * .75 &&
    overlapAreaRatio(old.words[1].bbox, cand.words[1].bbox) >= .65;
}

/** Coverage-first local merging. Candidates cannot rewrite conflicting source
 * numbers or substantial old text. Add only high-confidence spatial gaps.
 * Exact folded-string alternatives can improve a weak accent reading. */
export function mergeFaintUiLines(base: readonly LiveTextLine[], candidates: readonly LiveTextLine[]): LiveTextLine[] {
  const result = [...base];
  for (const cand of candidates) {
    if ((cand.confidence ?? 0) < 76 || comparable(cand.text).length < 2) continue;
    const overlaps = result.filter(line => overlapAreaRatio(line.bbox, cand.bbox) >= .26);
    if (!overlaps.length) { result.push(cand); continue; }
    if (overlaps.length === 1) {
      const old = overlaps[0], same = comparable(old.text) === comparable(cand.text);
      if (isMeasuredCurrencyPrefixCompletion(old, cand)) {
        result[result.indexOf(old)] = cand;
        continue;
      }
      if (same && !/\d/.test(old.text) && (cand.confidence ?? 0) >= (old.confidence ?? 0) + 10) {
        result[result.indexOf(old)] = cand;
        continue;
      }
      const longer = comparable(cand.text).length >= comparable(old.text).length + 3 &&
        comparable(cand.text).includes(comparable(old.text));
      if (longer && !/\d/.test(old.text) && cand.text.includes(old.text.trim()) && (cand.confidence ?? 0) >= 88) {
        result[result.indexOf(old)] = cand;
        continue;
      }
    }
    // A sparse tile may see two table cells as a single line. Recover only
    // individual words not touching the old measured words, never a fused row.
    const uncovered = cand.words.filter(word => (word.confidence ?? 0) >= 85 &&
      comparable(word.text).length >= 2 &&
      !result.some(line => line.words.some(old => overlapAreaRatio(old.bbox, word.bbox) >= .20)));
    // Require at least one spatially distinct complete token; do not stitch
    // fragments from opposite ends of a line into fabricated OCR text.
    for (const word of uncovered) {
      result.push({ text: word.text, bbox: word.bbox, words: [word], confidence: word.confidence });
    }
  }
  return result;
}

export const SHORT_WORD_CROP_VARIANTS = [
  { scale: 4, filter: 'grayscale(100%)' },
  { scale: 3.5, filter: 'grayscale(100%) contrast(115%)' },
] as const;
export const SHORT_WORD_CROP_PAD = 16;
export interface ShortWordRegion extends DarkUiRegion {
  lineIndex: number;
}
const shortAlphabeticToken = /^(\p{Script=Latin}{2,5})([.!?,;:]?)$/u;
const foldVietnamese = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

/** Short, isolated small alphabetic tokens can lose Vietnamese marks in page
 * segmentation, even at high reported confidence. Never reread numeric
 * identifiers or ordinary paragraph words. */
export function selectShortWordRegions(lines: readonly LiveTextLine[], width: number, height: number,
  limit = 32): ShortWordRegion[] {
  const result: Array<ShortWordRegion & {score:number}> = [];
  for (const [lineIndex,line] of lines.entries()) {
    if (line.words.length !== 1 || !shortAlphabeticToken.test(line.text.normalize('NFC'))) continue;
    const w = line.words[0];
    if ((w.confidence ?? 0) < 50 || w.text.trim() !== line.text.trim()) continue;
    const box = w.bbox, pixelH = (box.y1-box.y0)*height, pixelW = (box.x1-box.x0)*width;
    if (pixelH < 6 || pixelH > 23 || pixelW < 8 || pixelW > 105) continue;
    const margin = Math.max(4, Math.min(7, Math.ceil(pixelH*.33)));
    const region = {
      x0:Math.max(0,Math.floor(box.x0*width)-margin), y0:Math.max(0,Math.floor(box.y0*height)-margin),
      x1:Math.min(width,Math.ceil(box.x1*width)+margin), y1:Math.min(height,Math.ceil(box.y1*height)+margin),
      lineIndex, score:pixelH + (w.confidence ?? 50)*.035,
    };
    result.push(region);
  }
  // Rank first, then bound the more expensive neighbor checks even on dense
  // tables with thousands of cells. No crop should include another word.
  const chosen: ShortWordRegion[] = [];
  const boundedLimit = Math.max(0,Math.min(32,limit));
  for (const region of result.sort((a,b)=>a.score-b.score).slice(0,128)) {
    if (chosen.length >= boundedLimit) break;
    const neighboring = lines.some((other,index) => index !== region.lineIndex && other.words.some(word => {
      const x0=word.bbox.x0*width, x1=word.bbox.x1*width, y0=word.bbox.y0*height,y1=word.bbox.y1*height;
      const inter=Math.max(0,Math.min(x1,region.x1)-Math.max(x0,region.x0)) *
        Math.max(0,Math.min(y1,region.y1)-Math.max(y0,region.y0));
      const original=lines[region.lineIndex].words[0].bbox;
      const ox0=original.x0*width,ox1=original.x1*width,oy0=original.y0*height,oy1=original.y1*height;
      const rowOverlap=Math.max(0,Math.min(y1,oy1)-Math.max(y0,oy0));
      const gap=Math.max(0,x0-ox1,ox0-x1);
      const nearParagraphWord=rowOverlap>=Math.min(y1-y0,oy1-oy0)*.5 &&
        gap<=Math.max(y1-y0,oy1-oy0)*.8;
      return inter / Math.max(1,(x1-x0)*(y1-y0)) > .08 || nearParagraphWord;
    }));
    if (!neighboring) chosen.push(region);
  }
  return chosen;
}

/** Accept a measured, independently repeated reading of the same letters
 * and existing punctuation. No inferred vocabulary or digit substitution. */
export function mergeAgreedShortWord(original: LiveTextLine, raw: LiveTextLine, contrast: LiveTextLine): LiveTextLine {
  const originalMatch = shortAlphabeticToken.exec(original.text.normalize('NFC'));
  const a = shortAlphabeticToken.exec(raw.text.normalize('NFC'));
  const b = shortAlphabeticToken.exec(contrast.text.normalize('NFC'));
  if (!originalMatch || !a || !b || original.words.length !== 1 || raw.words.length !== 1 || contrast.words.length !== 1) return original;
  if (a[1] !== b[1] || a[1] === originalMatch[1] || foldVietnamese(a[1]) !== foldVietnamese(originalMatch[1])) return original;
  if (Math.min(raw.confidence ?? 0, contrast.confidence ?? 0, raw.words[0].confidence ?? 0, contrast.words[0].confidence ?? 0) < 92) return original;
  const old=original.words[0].bbox, ra=raw.words[0].bbox, rb=contrast.words[0].bbox;
  const w=old.x1-old.x0,h=old.y1-old.y0;
  if (w<=0 || h<=0 || overlapAreaRatio(old,ra)<.68 || overlapAreaRatio(old,rb)<.68 || overlapAreaRatio(ra,rb)<.8) return original;
  const geometryOK=(next: LiveTextLine['bbox'])=>{
    const nw=next.x1-next.x0,nh=next.y1-next.y0;
    return nw/w>=.7 && nw/w<=1.35 && nh/h>=.6 && nh/h<=1.8 &&
      Math.abs((next.x0+next.x1-old.x0-old.x1)/2)<=w*.18 &&
      Math.abs((next.y0+next.y1-old.y0-old.y1)/2)<=h*.38;
  };
  if (!geometryOK(ra) || !geometryOK(rb)) return original;
  const bbox = {
    x0:Math.min(old.x0,ra.x0,rb.x0), x1:Math.max(old.x1,ra.x1,rb.x1),
    y0:Math.min(old.y0,ra.y0,rb.y0), y1:Math.max(old.y1,ra.y1,rb.y1),
  };
  // Punctuation can belong to a real abbreviation: do not remove it solely
  // because a recropped recognizer omitted it.
  const text=a[1]+originalMatch[2];
  const confidence=Math.min(raw.confidence ?? 0,contrast.confidence ?? 0);
  return {...original,text,bbox,confidence,words:[{text,bbox,confidence}]};
}
