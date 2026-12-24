import JSZip from 'jszip';
import {
  getCompressionTierMeta,
  type PdfCompressionTier,
  type ScannedPage,
} from '@/types/scanner';

export interface PdfJpegPageInput {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;

const encoder = new TextEncoder();

function encodeAscii(str: string): Uint8Array {
  return encoder.encode(str);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Pure TypeScript, zero-watermark PDF 1.4 generator embedding raw JPEG (/DCTDecode) streams
 * directly into auto-oriented A4 pages (portrait 595.28x841.89pt or landscape 841.89x595.28pt).
 * Fast (<50ms for 10 pages), zero external dependencies, 100% offline.
 */
export function buildZeroWatermarkPdf(pages: readonly PdfJpegPageInput[]): Uint8Array {
  if (!pages.length) {
    throw new Error('Cần ít nhất 1 trang để tạo tệp PDF.');
  }

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // Object 0 is always free
  let byteOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.byteLength;
  };

  const pushStr = (s: string) => pushBytes(encodeAscii(s));

  // Header + binary comment marker per PDF 1.4 spec
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  // Object layout:
  // 1: Catalog
  // 2: Pages
  // For each page i (0..N-1):
  //   pageObj = 3 + i * 3
  //   imgObj  = 4 + i * 3
  //   contentObj = 5 + i * 3
  const pageObjIds: number[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    pageObjIds.push(3 + i * 3);
  }

  const beginObj = (objNum: number) => {
    offsets[objNum] = byteOffset;
    pushStr(`${objNum} 0 obj\n`);
  };

  // Obj 1: Catalog
  beginObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  beginObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  // Page objects
  for (let i = 0; i < pages.length; i += 1) {
    const p = pages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;

    const imgW = Math.max(1, Math.round(p.width));
    const imgH = Math.max(1, Math.round(p.height));
    const isLandscape = imgW > imgH * 1.05;
    const pageW = isLandscape ? A4_HEIGHT_PT : A4_WIDTH_PT;
    const pageH = isLandscape ? A4_WIDTH_PT : A4_HEIGHT_PT;

    // Fit image inside A4 page preserving aspect ratio (centered)
    const scale = Math.min(pageW / imgW, pageH / imgH);
    const drawW = +(imgW * scale).toFixed(2);
    const drawH = +(imgH * scale).toFixed(2);
    const drawX = +((pageW - drawW) / 2).toFixed(2);
    const drawY = +((pageH - drawH) / 2).toFixed(2);

    // Page dictionary
    beginObj(pageObjId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    // Image XObject (/DCTDecode)
    beginObj(imgObjId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    // Content stream drawing the image
    const contentStr = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;
    const contentBytes = encodeAscii(contentStr);
    beginObj(contentObjId);
    pushStr(`<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');
  }

  // Cross-reference table
  const xrefOffset = byteOffset;
  const totalObjects = 2 + pages.length * 3 + 1;
  pushStr(`xref\n0 ${totalObjects}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < totalObjects; i += 1) {
    const off = String(offsets[i] || 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }

  pushStr(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return concatBytes(chunks);
}

/**
 * Estimates exported PDF size in bytes for the selected compression tier without encoding.
 */
export function estimatePdfSizeBytes(
  pages: readonly Pick<ScannedPage, 'processedBlob' | 'width' | 'height'>[],
  tier: PdfCompressionTier
): number {
  const multiplier = tier === 'hd' ? 1.08 : tier === 'balanced' ? 0.62 : 0.34;
  let sum = 2048; // PDF header + xref overhead
  for (const page of pages) {
    const base = page.processedBlob?.size || 120_000;
    sum += Math.max(18_000, Math.round(base * multiplier));
  }
  return sum;
}

/**
 * Re-encodes a processed page Blob to a JPEG byte array matching the requested compression tier.
 */
async function reencodePageForTier(
  blob: Blob,
  tier: PdfCompressionTier
): Promise<PdfJpegPageInput> {
  const meta = getCompressionTierMeta(tier);
  const canvas = document.createElement('canvas');
  let bmp: ImageBitmap | null = null;
  let objUrl: string | null = null;

  try {
    let rawW = 1;
    let rawH = 1;
    let imgEl: HTMLImageElement | null = null;

    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(blob);
      rawW = bmp.width;
      rawH = bmp.height;
    } else {
      objUrl = URL.createObjectURL(blob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Không thể đọc ảnh trang quét'));
        img.src = objUrl!;
      });
      rawW = imgEl.naturalWidth;
      rawH = imgEl.naturalHeight;
    }

    const longest = Math.max(rawW, rawH);
    const scale = longest > meta.maxEdge ? meta.maxEdge / longest : 1;
    const width = Math.max(16, Math.round(rawW * scale));
    const height = Math.max(16, Math.round(rawH * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Không thể khởi tạo canvas xuất PDF');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (bmp) ctx.drawImage(bmp, 0, 0, width, height);
    else if (imgEl) ctx.drawImage(imgEl, 0, 0, width, height);

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể nén trang PDF'))),
        'image/jpeg',
        meta.jpegQuality
      );
    });
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
    return { jpegBytes, width, height };
  } finally {
    if (bmp) bmp.close();
    if (objUrl) URL.revokeObjectURL(objUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function exportPagesToPdfBlob(
  pages: readonly ScannedPage[],
  tier: PdfCompressionTier = 'balanced',
  onProgress?: (current: number, total: number) => void
): Promise<Blob> {
  if (!pages.length) {
    throw new Error('Không có trang nào để xuất PDF.');
  }
  const encodedPages: PdfJpegPageInput[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    onProgress?.(i + 1, pages.length);
    const encoded = await reencodePageForTier(pages[i].processedBlob, tier);
    encodedPages.push(encoded);
  }
  const pdfBytes = buildZeroWatermarkPdf(encodedPages);
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

export function sanitizeScanFilename(title: string, ext: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || 'Tai-lieu-quet';
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`;
  return base.toLowerCase().endsWith(normalizedExt.toLowerCase())
    ? base
    : `${base}${normalizedExt}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

/**
 * Shares a generated PDF via Web Share API when supported (iOS/Android/Windows share sheet),
 * falling back seamlessly to direct file download.
 */
export async function shareOrDownloadPdf(
  pdfBlob: Blob,
  title: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = sanitizeScanFilename(title, '.pdf');
  const file = new File([pdfBlob], filename, { type: 'application/pdf' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: title.trim() || 'Tài liệu quét Buyo',
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall back to download on unexpected share failure
    }
  }

  triggerBlobDownload(pdfBlob, filename);
  return 'downloaded';
}

/**
 * Exports 1 page as a single `.jpg`, or multiple pages as a `.zip` archive via JSZip.
 */
export async function exportPagesToImageOrZip(
  pages: readonly ScannedPage[],
  title: string,
  tier: PdfCompressionTier = 'balanced'
): Promise<{ filename: string; count: number }> {
  if (!pages.length) {
    throw new Error('Không có trang nào để tải ảnh.');
  }

  if (pages.length === 1) {
    const encoded = await reencodePageForTier(pages[0].processedBlob, tier);
    const jpgBlob = new Blob([encoded.jpegBytes.buffer as ArrayBuffer], { type: 'image/jpeg' });
    const filename = sanitizeScanFilename(title, '.jpg');
    triggerBlobDownload(jpgBlob, filename);
    return { filename, count: 1 };
  }

  const zip = new JSZip();
  const baseName = sanitizeScanFilename(title, '').replace(/\.$/, '');
  for (let i = 0; i < pages.length; i += 1) {
    const encoded = await reencodePageForTier(pages[i].processedBlob, tier);
    const pageNum = String(i + 1).padStart(2, '0');
    zip.file(`${baseName}_trang_${pageNum}.jpg`, encoded.jpegBytes);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const filename = sanitizeScanFilename(title, '.zip');
  triggerBlobDownload(zipBlob, filename);
  return { filename, count: pages.length };
}

/**
 * Renders every page of an imported PDF file into JPEG Blobs using `pdfjs-dist`
 * so users can drop/import PDFs directly into the Document Scanner library.
 */
export async function renderPdfFileToImageBlobs(
  file: File,
  maxPages = 50
): Promise<Array<{ blob: Blob; width: number; height: number }>> {
  const pdfjs = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  if (pdfjs.GlobalWorkerOptions && workerModule?.default) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });

  const pdfDoc = await loadingTask.promise;
  const results: Array<{ blob: Blob; width: number; height: number }> = [];
  const limit = Math.min(pdfDoc.numPages, maxPages);

  try {
    for (let pageNum = 1; pageNum <= limit; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longest = Math.max(baseViewport.width, baseViewport.height);
      const renderScale = Math.min(2.2, Math.max(1.2, 1800 / Math.max(1, longest)));
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Không thể xuất trang PDF'))),
            'image/jpeg',
            0.9
          );
        });
        results.push({ blob, width: canvas.width, height: canvas.height });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }
  } finally {
    const maybeDestroyable = pdfDoc as unknown as { destroy?: () => Promise<void> };
    if (typeof maybeDestroyable.destroy === 'function') {
      await maybeDestroyable.destroy();
    }
  }

  return results;
}
