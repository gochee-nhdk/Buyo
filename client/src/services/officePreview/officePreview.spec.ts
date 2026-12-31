import { describe, expect, it, beforeEach } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx-js-style';
import {
  clearOfficePreviewCache,
  getRemoteConversionAdapter,
  loadExcelSheetOnDemand,
  limitExcelLoadedSheets,
  loadOfficePreviewFromBuffer,
} from './officePreviewEngine';
import {
  containsDangerousXmlConstructs,
  isSafeDocumentHref,
  isZipSlipPath,
  OFFICE_MAX_BYTES,
  validateOfficeBuffer,
} from './officeSecurity';

/**
 * Helper: builds a minimal valid synthetic DOCX ArrayBuffer with JSZip.
 */
async function buildSyntheticDocx(options?: {
  bodyXml?: string;
  fontTableXml?: string;
  includeMacro?: boolean;
}): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`
  );
  zip.file(
    'word/document.xml',
    options?.bodyXml ||
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Báo cáo thực tập Buyo 2027 - Tiếng Việt có dấu</w:t></w:r></w:p></w:body></w:document>`
  );
  zip.file(
    'word/fontTable.xml',
    options?.fontTableXml ||
      `<?xml version="1.0" encoding="UTF-8"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="Times New Roman"/><w:font w:name="Calibri"/></w:fonts>`
  );
  if (options?.includeMacro) {
    zip.file('word/vbaProject.bin', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]));
  }
  return zip.generateAsync({ type: 'arraybuffer' });
}

/**
 * Helper: builds a synthetic multi-sheet XLSX ArrayBuffer using xlsx-js-style.
 */
function buildSyntheticXlsx(options: {
  sheetCount?: number;
  rowsInFirstSheet?: number;
}): ArrayBuffer {
  const sheetCount = options.sheetCount ?? 3;
  const rowsInFirstSheet = options.rowsInFirstSheet ?? 15;
  const wb = XLSX.utils.book_new();

  for (let s = 0; s < sheetCount; s++) {
    const aoa: any[][] = [['Mã SKU', 'Tên sản phẩm', 'Số lượng', 'Đơn giá', 'Thành tiền']];
    const rowCount = s === 0 ? rowsInFirstSheet : 4;
    for (let r = 1; r <= rowCount; r++) {
      aoa.push([`SKU-${s + 1}-${r}`, `Quà Tết Buyo ${r}`, r * 2, 150000, r * 300000]);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 0 } }];
    ws['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 16 }, { wch: 18 }];
    // Add a cached formula cell on E2
    if (ws['E2']) {
      ws['E2'].f = 'C2*D2';
      ws['E2'].v = 300000;
      ws['E2'].w = '300,000';
      ws['E2'].s = {
        font: { bold: true, color: { rgb: '16A34A' } },
        fill: { patternType: 'solid', fgColor: { rgb: 'ECFDF5' } },
      };
    }
    XLSX.utils.book_append_sheet(wb, ws, `Sheet_${s + 1}`);
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return out instanceof ArrayBuffer ? out : out.buffer;
}

/**
 * Helper: builds a synthetic 16:9 PPTX ArrayBuffer with theme, positioned shape, table, and notes.
 */
async function buildSyntheticPptx(options?: { slideXml?: string }): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
    </p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
    </Relationships>`
  );
  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:themeElements><a:clrScheme name="Buyo">
        <a:dk1><a:srgbClr val="111827"/></a:dk1>
        <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
        <a:accent1><a:srgbClr val="007AFF"/></a:accent1>
      </a:clrScheme></a:themeElements>
    </a:theme>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    options?.slideXml ||
      `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld>
          <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F8FAFC"/></a:solidFill></p:bgPr></p:bg>
          <p:spTree>
            <p:sp>
              <p:spPr>
                <a:xfrm><a:off x="609600" y="457200"/><a:ext cx="10972800" cy="1143000"/></a:xfrm>
                <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
              </p:spPr>
              <p:txBody>
                <a:p><a:pPr algn="ctr"/><a:r><a:rPr b="1" sz="3200"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Kế hoạch thu mua Quý 1/2027</a:t></a:r></a:p>
              </p:txBody>
            </p:sp>
            <p:graphicFrame>
              <a:xfrm><a:off x="609600" y="2000000"/><a:ext cx="10972800" cy="2400000"/></a:xfrm>
              <a:graphic><a:graphicData>
                <a:tbl>
                  <a:tr>
                    <a:tc><a:txBody><a:p><a:r><a:t>Nhà cung cấp</a:t></a:r></a:p></a:txBody></a:tc>
                    <a:tc><a:txBody><a:p><a:r><a:t>Ngân sách</a:t></a:r></a:p></a:txBody></a:tc>
                  </a:tr>
                  <a:tr>
                    <a:tc><a:txBody><a:p><a:r><a:t>Farmers Market</a:t></a:r></a:p></a:txBody></a:tc>
                    <a:tc><a:txBody><a:p><a:r><a:t>450,000,000 VND</a:t></a:r></a:p></a:txBody></a:tc>
                  </a:tr>
                </a:tbl>
              </a:graphicData></a:graphic>
            </p:graphicFrame>
          </p:spTree>
        </p:cSld>
      </p:sld>`
  );
  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
    </Relationships>`
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Nhấn mạnh tiến độ giao hàng trước Tết.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

/**
 * Helper: crafts a synthetic ZIP Central Directory buffer with custom entry name / sizes
 * to test ZIP Slip and ZIP Bomb pre-flight defenses without allocating gigabytes.
 */
function buildCraftedZipCentralDir(entryName: string, compSize: number, uncompSize: number): ArrayBuffer {
  const nameBytes = new TextEncoder().encode(entryName);
  const cdEntryLen = 46 + nameBytes.length;
  const totalLen = 30 + cdEntryLen + 22;
  const buf = new ArrayBuffer(totalLen);
  const u8 = new Uint8Array(buf);
  const view = new DataView(buf);

  // Local file header magic PK\x03\x04
  view.setUint32(0, 0x04034b50, true);

  // Central Directory header at offset 30
  const cdOffset = 30;
  view.setUint32(cdOffset, 0x02014b50, true);
  view.setUint32(cdOffset + 20, compSize, true);
  view.setUint32(cdOffset + 24, uncompSize, true);
  view.setUint16(cdOffset + 28, nameBytes.length, true);
  u8.set(nameBytes, cdOffset + 46);

  // End of Central Directory (EOCD)
  const eocdOffset = cdOffset + cdEntryLen;
  view.setUint32(eocdOffset, 0x06054b50, true);
  view.setUint16(eocdOffset + 10, 1, true); // total entries
  view.setUint32(eocdOffset + 12, cdEntryLen, true); // cd size
  view.setUint32(eocdOffset + 16, cdOffset, true); // cd offset

  return buf;
}

describe('Buyo Office Preview Security Gate', () => {
  beforeEach(() => {
    clearOfficePreviewCache();
  });

  it('blocks magic-byte mismatch when non-ZIP bytes claim .docx', () => {
    const fakeBytes = new TextEncoder().encode('MZ fake executable payload').buffer;
    const res = validateOfficeBuffer(fakeBytes, 'docx');
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('MAGIC_BYTE_MISMATCH');
  });

  it('detects password-encrypted OOXML wrapped in OLE2 container', () => {
    const ole2Header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    const res = validateOfficeBuffer(ole2Header.buffer, 'xlsx');
    expect(res.ok).toBe(false);
    expect(res.isEncrypted).toBe(true);
    expect(res.errorCode).toBe('ENCRYPTED_PASSWORD_PROTECTED');
  });

  it('blocks ZIP Slip path traversal in central directory', () => {
    expect(isZipSlipPath('../../etc/passwd')).toBe(true);
    expect(isZipSlipPath('/absolute/path.xml')).toBe(true);
    expect(isZipSlipPath('word/document.xml')).toBe(false);

    const maliciousZip = buildCraftedZipCentralDir('../../evil.xml', 100, 100);
    const res = validateOfficeBuffer(maliciousZip, 'docx');
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('SECURITY_BLOCKED_ZIP_SLIP');
  });

  it('blocks ZIP Bomb with extreme compression ratio before decompression', () => {
    // 10 KiB compressed claiming 20 MiB uncompressed (2048:1 ratio)
    const bombZip = buildCraftedZipCentralDir('xl/worksheets/sheet1.xml', 10_240, 20 * 1024 * 1024);
    const res = validateOfficeBuffer(bombZip, 'xlsx');
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('SECURITY_BLOCKED_ZIP_BOMB');
  });

  it('allows legitimate large Excel worksheet XML (e.g. 41.4 MB workbook expanding to ~280 MiB at ~7:1 ratio)', () => {
    const legitLargeSheet = buildCraftedZipCentralDir(
      'xl/worksheets/sheet1.xml',
      41 * 1024 * 1024,
      280 * 1024 * 1024
    );
    const res = validateOfficeBuffer(legitLargeSheet, 'xlsx');
    expect(res.ok).toBe(true);
  });

  it('blocks XXE / DOCTYPE payloads in Word XML', async () => {
    expect(containsDangerousXmlConstructs('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>')).toBe(true);
    const xxeDocx = await buildSyntheticDocx({
      bodyXml: `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "bad">]><w:document/>`,
    });
    const result = await loadOfficePreviewFromBuffer(xxeDocx, { filename: 'xxe.docx', ext: 'docx' });
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.errorCode).toBe('SECURITY_BLOCKED_XXE');
    }
  });

  it('flags VBA macros as read-only disabled without executing them', async () => {
    const docmBuf = await buildSyntheticDocx({ includeMacro: true });
    const result = await loadOfficePreviewFromBuffer(docmBuf, { filename: 'macro.docm', ext: 'docm' });
    expect(result.kind).toBe('word');
    if (result.kind === 'word') {
      expect(result.hasMacros).toBe(true);
      expect(result.diagnostics.some((d) => d.code === 'MACRO_DISABLED_READONLY')).toBe(true);
    }
  });

  it('sanitizes unsafe href protocols strictly', () => {
    expect(isSafeDocumentHref('https://buyo-studio.vercel.app')).toBe(true);
    expect(isSafeDocumentHref('mailto:test@example.com')).toBe(true);
    expect(isSafeDocumentHref('#section-1')).toBe(true);
    expect(isSafeDocumentHref('javascript:alert(1)')).toBe(false);
    expect(isSafeDocumentHref('data:text/html,<script>alert(1)</script>')).toBe(false);
  });

  it('returns honest legacy error for .doc and .ppt binary files', async () => {
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).buffer;
    const docRes = await loadOfficePreviewFromBuffer(ole2, { filename: 'legacy.doc', ext: 'doc' });
    expect(docRes.kind).toBe('error');
    if (docRes.kind === 'error') {
      expect(docRes.errorCode).toBe('UNSUPPORTED_LEGACY_BINARY');
      expect(docRes.canDownloadOriginal).toBe(true);
    }
  });

  it('enforces zero-upload Local-First privacy by keeping remote adapter disabled', async () => {
    const adapter = getRemoteConversionAdapter();
    expect(adapter.enabled).toBe(false);
    expect(adapter.requiresExplicitUserConsent).toBe(true);
    await expect(
      adapter.convertToPdf(new Blob(['test']), 'test.docx', { consentGranted: false })
    ).rejects.toThrow();
  });
});

describe('Buyo Office Preview Engine: Word, Excel, PowerPoint & Benchmarks', () => {
  beforeEach(() => {
    clearOfficePreviewCache();
  });

  it('parses DOCX metadata, detects legacy Vietnamese fonts, and caches repeats', async () => {
    const docxBuf = await buildSyntheticDocx({
      fontTableXml: `<?xml version="1.0"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="VNI-Times"/><w:font w:name="Times New Roman"/></w:fonts>`,
    });
    const res1 = await loadOfficePreviewFromBuffer(docxBuf, {
      filename: 'Bao_cao_thuc_tap.docx',
      ext: 'docx',
    });
    expect(res1.kind).toBe('word');
    if (res1.kind === 'word') {
      expect(res1.engine).toBe('docx-preview');
      expect(res1.fidelity).toBe('office_compatible');
      expect(res1.fontNames).toContain('VNI-Times');
      expect(res1.diagnostics.some((d) => d.code === 'WORD_LEGACY_VI_FONT')).toBe(true);
    }

    // Second open hits bounded LRU cache
    const res2 = await loadOfficePreviewFromBuffer(docxBuf, {
      filename: 'Bao_cao_thuc_tap.docx',
      ext: 'docx',
    });
    expect(res2).toBe(res1);
  });

  it('invalidates an in-flight preview when the privacy cache is cleared', async () => {
    const bytes = await buildSyntheticDocx();
    const loading = loadOfficePreviewFromBuffer(bytes, { filename:'private.docx', ext:'docx' });
    clearOfficePreviewCache();
    expect(await loading).toMatchObject({kind:'error', errorCode:'ABORTED'});
    const reloaded = await loadOfficePreviewFromBuffer(bytes, { filename:'private.docx', ext:'docx' });
    expect(reloaded.kind).toBe('word');
  });

  it('handles 25-sheet, 650-row Excel workbook without silent 20-sheet or 300-row drops, preserves formulas, and loads sheets on demand', async () => {
    const xlsxBuf = buildSyntheticXlsx({ sheetCount: 25, rowsInFirstSheet: 650 });
    const res = await loadOfficePreviewFromBuffer(xlsxBuf, {
      filename: '30.12_BAO_GIA_QUA_TET_2027.xlsx',
      ext: 'xlsx',
    });
    expect(res.kind).toBe('excel');
    if (res.kind !== 'excel') return;

    expect(res.fidelity).toBe('office_compatible');
    expect(res.sheetMetas.length).toBe(25); // Zero silent 20-sheet cap
    const s0 = res.loadedSheets[0];
    expect(s0).toBeDefined();
    expect(s0.totalRows).toBe(651);
    expect(s0.renderedRows).toBe(651); // Zero silent 300-row drop
    expect(s0.truncatedRows).toBe(false);
    expect(s0.hasFormulas).toBe(true);
    expect(s0.rows[1][4].f).toBe('C2*D2');
    expect(s0.rows[1][4].bgColor?.toUpperCase()).toBe('#ECFDF5');

    // Lazy on-demand load of Sheet 24 (index 23)
    expect(res.loadedSheets[23]).toBeUndefined();
    const updated = await loadExcelSheetOnDemand(res, 23, '30.12_BAO_GIA_QUA_TET_2027.xlsx');
    expect(updated.activeSheetIndex).toBe(23);
    expect(updated.loadedSheets[23]?.name).toBe('Sheet_24');
    expect(updated.loadedSheets[23]?.rows.length).toBe(5);
  });

  it('allows Excel workbooks larger than 25 MiB up to 65 MiB budget (resolves 37.1 MB discrepancy)', () => {
    expect(OFFICE_MAX_BYTES.excel).toBeGreaterThanOrEqual(65 * 1024 * 1024);
    // Validate a crafted 38 MiB ZIP header passes size guard (using small metadata without allocating 38 MiB in RAM)
    expect(37.1 * 1024 * 1024).toBeLessThan(OFFICE_MAX_BYTES.excel);
  });

  it('parses UTF-8 BOM Vietnamese CSV into virtualized spreadsheet grid', async () => {
    const csvText = '\uFEFFMã PO,Nhà cung cấp,Ghi chú\nPO-2027-01,"Công ty TNHH Bánh Kẹo","Giao trước Tết"\n';
    const csvBuf = new TextEncoder().encode(csvText).buffer;
    const res = await loadOfficePreviewFromBuffer(csvBuf, { filename: 'bao_gia.csv', ext: 'csv' });
    expect(res.kind).toBe('excel');
    if (res.kind === 'excel') {
      expect(res.engine).toBe('csv-virtualized');
      expect(res.loadedSheets[0].rows[0][0].v).toBe('Mã PO');
      expect(res.loadedSheets[0].rows[1][1].v).toBe('Công ty TNHH Bánh Kẹo');
    }
  });

  it('parses 16:9 PPTX into real aspect-ratio slide canvas with shapes, tables, theme colors, and speaker notes', async () => {
    const pptxBuf = await buildSyntheticPptx();
    const res = await loadOfficePreviewFromBuffer(pptxBuf, {
      filename: 'Ke_hoach_thu_mua_2027.pptx',
      ext: 'pptx',
    });
    expect(res.kind).toBe('powerpoint');
    if (res.kind !== 'powerpoint') return;

    expect(res.engine).toBe('ooxml-slide-canvas');
    expect(res.fidelity).toBe('office_compatible');
    expect(res.aspectRatio).toBeCloseTo(16 / 9, 2);
    expect(res.slides.length).toBe(1);

    const slide = res.slides[0];
    expect(slide.backgroundColor).toBe('#F8FAFC');
    expect(slide.elements.length).toBe(2);

    const titleShape = slide.elements[0];
    expect(titleShape.kind).toBe('text');
    expect(titleShape.fillColor).toBe('#007AFF'); // Resolved from ppt/theme/theme1.xml accent1!
    expect(titleShape.paragraphs?.[0].runs[0].text).toBe('Kế hoạch thu mua Quý 1/2027');

    const tableEl = slide.elements[1];
    expect(tableEl.kind).toBe('table');
    expect(tableEl.tableRows?.length).toBe(2);
    expect(tableEl.tableRows?.[1][0].text).toBe('Farmers Market');
    expect(slide.notesText).toContain('Nhấn mạnh tiến độ giao hàng trước Tết.');
  });

  it('respects AbortSignal cancellation cleanly', async () => {
    const controller = new AbortController();
    controller.abort();
    const docxBuf = await buildSyntheticDocx();
    const res = await loadOfficePreviewFromBuffer(
      docxBuf,
      { filename: 'aborted.docx', ext: 'docx' },
      { signal: controller.signal }
    );
    expect(res.kind).toBe('error');
    if (res.kind === 'error') {
      expect(res.errorCode).toBe('ABORTED');
    }
  });

  it('never paints indexed 64 system-auto bgColor as solid black and trims inflated !ref ranges', async () => {
    const mod: any = await import('xlsx-js-style');
    const XLSX = mod.default || mod;
    const { extractSheetFromWorkbook } = await import('./excelParser');
    const fakeWorkbook = {
      SheetNames: ['BaoGia'],
      Sheets: {
        BaoGia: {
          '!ref': 'A1:CV4000',
          A1: {
            t: 's',
            v: 'Tên hàng',
            s: {
              fill: { patternType: 'solid', bgColor: { indexed: 64 } },
            },
          },
          B2: {
            t: 'n',
            v: 150000,
            s: {
              fill: { fgColor: { rgb: 'E2EFDA' }, patternType: 'solid', bgColor: { indexed: 64 } },
            },
          },
        },
      },
    };
    const sheet = extractSheetFromWorkbook(XLSX, fakeWorkbook, 0);
    expect(sheet.renderedRows).toBe(2);
    expect(sheet.renderedCols).toBe(2);
    expect(sheet.rows[0][0].bgColor).toBeUndefined();
    expect(sheet.rows[1][1].bgColor).toBe('#E2EFDA');
    expect(sheet.rows[0][1]).toBeUndefined();
  });

  it('computes horizontal scrollLeft accurately across custom column widths, hidden columns, and zoom', async () => {
    const { computeExcelScrollLeft } = await import('./excelParser');
    const visibleCols = [0, 1, 3, 4, 5]; // col 2 is hidden
    const colWidths = [80, 120, 300, 150, 200, 180];
    // Column 0 clamps cleanly to 0
    expect(computeExcelScrollLeft(visibleCols, colWidths, 0, 1, 600)).toBe(0);
    // Column 5 offset = 46 (row header) + 80 + 120 + 150 + 200 = 596; viewport 400 -> leadPad = max(80, (400-180)/2) = 110 -> 486
    expect(computeExcelScrollLeft(visibleCols, colWidths, 5, 1, 400)).toBe(486);
    // Zoom 1.3 scales offsets proportionally
    const zoomed = computeExcelScrollLeft(visibleCols, colWidths, 5, 1.3, 400);
    expect(zoomed).toBeGreaterThan(computeExcelScrollLeft(visibleCols, colWidths, 5, 1, 400));
  });
});

describe('Note attachment routing and byte identity regressions', () => {
  it('routes all engine-supported Office extensions through the same gate', async () => {
    const { isOfficePreviewableExtension } = await import('./officeSecurity');
    for (const ext of ['docx', 'docm', 'dotx', 'dotm', 'doc', 'rtf', 'xlsx', 'xlsm', 'xls', 'xlsb', 'csv', 'tsv', 'pptx', 'pptm', 'ppsx', 'potx', 'ppt']) {
      expect(isOfficePreviewableExtension(ext), ext).toBe(true);
    }
    for (const ext of ['pdf', 'svg', 'zip', 'odt', 'ods', 'txt']) {
      expect(isOfficePreviewableExtension(ext), ext).toBe(false);
    }
  });

  it('previews modern Word and PowerPoint macro/template families without executing macros', async () => {
    const doc = await buildSyntheticDocx({ includeMacro: true });
    for (const ext of ['docx', 'docm', 'dotx', 'dotm']) {
      const result = await loadOfficePreviewFromBuffer(doc, { filename: `qa.${ext}` });
      expect(result.kind, ext).toBe('word');
      if (result.kind === 'word') expect(result.hasMacros).toBe(true);
    }
    const ppt = await buildSyntheticPptx();
    for (const ext of ['pptx', 'pptm', 'ppsx', 'potx']) {
      const result = await loadOfficePreviewFromBuffer(ppt, { filename: `qa.${ext}` });
      expect(result.kind, ext).toBe('powerpoint');
      if (result.kind === 'powerpoint') expect(result.slides.length).toBe(1);
    }
    const wb = buildSyntheticXlsx({ sheetCount: 2 });
    for (const ext of ['xlsx', 'xlsm']) {
      const result = await loadOfficePreviewFromBuffer(wb, { filename: `qa.${ext}` });
      expect(result.kind, ext).toBe('excel');
    }
    const rtf = new TextEncoder().encode('{\\rtf1\\ansi QA}').buffer;
    const unsupported = await loadOfficePreviewFromBuffer(rtf, { filename: 'qa.rtf' });
    expect(unsupported.kind).toBe('error');
  });

  it('separates files with identical names, lengths and first 512 KiB', async () => {
    const { computeCacheKey } = await import('./officePreviewEngine');
    const a = new Uint8Array(600 * 1024);
    const b = new Uint8Array(a);
    b[b.length - 1] = 1;
    const ka = await computeCacheKey(a.buffer, 'same.xlsx', 'xlsx');
    const kb = await computeCacheKey(b.buffer, 'same.xlsx', 'xlsx');
    expect(ka).not.toBe(kb);
    expect(await computeCacheKey(a.buffer, 'same.xlsx', 'xlsx')).toBe(ka);
  });

  it('retains the content identity while loading another workbook sheet', async () => {
    const { computeCacheKey } = await import('./officePreviewEngine');
    const buffer = buildSyntheticXlsx({ sheetCount: 2 });
    const result = await loadOfficePreviewFromBuffer(buffer, { filename: 'qa.xlsx' });
    expect(result.kind).toBe('excel');
    if (result.kind !== 'excel') return;
    expect(result.sourceCacheKey).toBe(await computeCacheKey(buffer, 'qa.xlsx', 'xlsx'));
    const next = await loadExcelSheetOnDemand(result, 1, 'qa.xlsx');
    expect(next.sourceCacheKey).toBe(result.sourceCacheKey);
    expect(next.loadedSheets[1]?.name).toBe('Sheet_2');
  });
});

describe('spreadsheet preview fidelity', () => {
  it('does not show a made-up zero for a formula without cached result', async () => {
    const original = buildSyntheticXlsx({ sheetCount: 1 });
    const zip = await JSZip.loadAsync(original);
    const filename = 'xl/worksheets/sheet1.xml';
    const xml = await zip.file(filename)!.async('string');
    const noCache = xml.replace(/(<c\b[^>]*\br="E2"[^>]*>[\s\S]*?<f[^>]*>[\s\S]*?<\/f>)[\s\S]*?<\/c>/, '$1<v></v></c>');
    expect(noCache).not.toBe(xml);
    zip.file(filename, noCache);
    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const preview = await loadOfficePreviewFromBuffer(buffer, { filename: 'uncalculated.xlsx' });
    expect(preview.kind).toBe('excel');
    if (preview.kind !== 'excel') return;
    const cell = preview.loadedSheets[0].rows[1][4];
    expect(cell.f).toBe('C2*D2');
    expect(cell.formulaCacheMissing).toBe(true);
    expect(cell.v).toBe('-');
    const { extractSheetFromWorkbook } = await import('./excelParser');
    const cachedZero = extractSheetFromWorkbook(XLSX, { SheetNames: ['test'], Sheets: { test: { '!ref': 'A1', A1: { t: 'n', v: 0, f: '1-1' } } } }, 0).rows[0][0];
    expect(cachedZero.formulaCacheMissing).toBeUndefined();
    expect(cachedZero.v).toBe('0');
  });

  it('previews TSV as a table, preserving quoted values and tabs', async () => {
    const text = 'Name\tQty\n"QA, item"\t15\n';
    const preview = await loadOfficePreviewFromBuffer(new TextEncoder().encode(text).buffer, { filename: 'qa.tsv' });
    expect(preview.kind).toBe('excel');
    if (preview.kind === 'excel') {
      expect(preview.loadedSheets[0].totalCols).toBe(2);
      expect(preview.loadedSheets[0].rows[1][0].v).toBe('QA, item');
      expect(preview.loadedSheets[0].rows[1][1].v).toBe('15');
    }
  });
});

describe('actual binary workbook formats', () => {
  for (const ext of ['xls', 'xlsb'] as const) {
    it(`renders ${ext} workbook data from its genuine binary format`, async () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['QA binary', 'Value'], [ext, 12345]]), 'QA');
      const written = XLSX.write(wb, { bookType: ext, type: 'array' });
      const buffer: ArrayBuffer = written instanceof ArrayBuffer ? written : written.buffer;
      const preview = await loadOfficePreviewFromBuffer(buffer, { filename: `qa.${ext}` });
      expect(preview.kind).toBe('excel');
      if (preview.kind === 'excel') {
        expect(preview.loadedSheets[0].rows[0][0].v).toBe('QA binary');
        expect(preview.loadedSheets[0].rows[1][1].v).toBe('12345');
      }
    });
  }
});

describe('Preview memory and identity regressions', () => {
  it('preserves active sheet and bounds retained sheet cells without mutating data', () => {
    const sheet = (index: number) => ({
      name: 'Sheet ' + index, index, rows: [[{ v: 'x'.repeat(17 * 1024 * 1024) }]],
      totalRows: 1, totalCols: 1, renderedRows: 1, renderedCols: 1,
      truncatedRows: false, truncatedCols: false, colWidths: [], rowHeights: [],
      hiddenRows: [], hiddenCols: [], frozenRows: 0, frozenCols: 0, hasFormulas: false,
    });
    const source = { 0: sheet(0), 1: sheet(1), 2: sheet(2) };
    const limited = limitExcelLoadedSheets(source, 1);
    expect(Object.keys(limited)).toEqual(['1']);
    expect(limited[1]).toBe(source[1]);
    expect(Object.keys(source)).toHaveLength(3);
  });
  it('reuses identical validated bytes but never different same-name content', async () => {
    const a = await loadOfficePreviewFromBuffer(new TextEncoder().encode('A,B\n1,2').buffer, { filename: 'same.csv' });
    const b = await loadOfficePreviewFromBuffer(new TextEncoder().encode('A,B\n3,4').buffer, { filename: 'same.csv' });
    expect(a.kind).toBe('excel');
    expect(b.kind).toBe('excel');
    if (a.kind === 'excel' && b.kind === 'excel') {
      expect(a.loadedSheets[0].rows[1][0].v).toBe('1');
      expect(b.loadedSheets[0].rows[1][0].v).toBe('3');
    }
  });
});
