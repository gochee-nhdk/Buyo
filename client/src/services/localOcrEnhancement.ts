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
