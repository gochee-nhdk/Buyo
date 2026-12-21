import { unzipSync, zipSync } from 'fflate';

export interface AppleSheetEnhancementOptions {
  /** Number of top rows to freeze (e.g. 4 freezes brand banner + table header). */
  freezeRow?: number;
  /** 6-char hex RGB for worksheet tab accent color (e.g. '1D1D1F', '0071E3'). */
  tabColorRgb?: string;
  /** Hide default Excel grey gridlines for a clean Apple solid-white canvas. */
  hideGridLines?: boolean;
  /** Configure Landscape Fit-to-1-Page-Wide print layout. */
  landscape?: boolean;
  /** Embed the Buyo / Company logo anchored cleanly in Column A spanning the header banner. */
  embedLogo?: boolean;
  /** Clip the embedded logo to a crisp native OOXML circle (used for custom company logos). */
  circularLogo?: boolean;
  /** Target 1:1 logo diameter in pixels (dynamically scaled to match company info rows). */
  logoSizePx?: number;
  /** Total header banner height in points (used to vertically center the logo cleanly). */
  bannerHeightPt?: number;
  /** Column A width in Excel character units (used to horizontally center the logo in Col A). */
  colAWidthChars?: number;
  /** True when Column A is a wide text column (e.g. Summary sheet) so logo stays left-aligned. */
  wideFirstCol?: boolean;
  /** Optional left-side print footer text. */
  footerLeft?: string;
}

export interface AppleWorkbookEnhancementOptions {
  sheets: AppleSheetEnhancementOptions[];
  logoPng?: Uint8Array | null;
  title?: string;
}

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

let cachedLogoPngPromise: Promise<Uint8Array | null> | null = null;

/**
 * Fetches the crisp Buyo app icon (256x256 PNG) once and caches it in memory.
 * Gracefully returns null in non-browser environments or offline uncached states.
 */
export const fetchAppLogoPng = async (): Promise<Uint8Array | null> => {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }
  if (!cachedLogoPngPromise) {
    cachedLogoPngPromise = (async () => {
      for (const path of ['/logo.png?v=4', '/icon-512.png?v=4', '/apple-touch-icon.png?v=4']) {
        try {
          const res = await fetch(path, { cache: 'force-cache' });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          const bytes = new Uint8Array(buf);
          // Verify PNG magic header (89 50 4E 47)
          if (
            bytes.length > 8 &&
            bytes[0] === 0x89 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x4e &&
            bytes[3] === 0x47
          ) {
            return bytes;
          }
        } catch {
          // Try next fallback icon
        }
      }
      return null;
    })();
  }
  return cachedLogoPngPromise;
};

const escapeXml = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * Builds an OOXML DrawingML XML with a 1:1 logo anchored cleanly inside Column A
 * using oneCellAnchor (so aspect ratio never distorts regardless of column width or DPI).
 * Scales smoothly to match the exact vertical span of the company info rows.
 */
const buildLogoDrawingXml = (drawingId: number, sheetCfg?: AppleSheetEnhancementOptions): string => {
  const EMU_PER_PX = 9525;
  const EMU_PER_PT = 12700;
  const isCustomSize = Boolean(
    sheetCfg && (sheetCfg.logoSizePx !== undefined || sheetCfg.bannerHeightPt !== undefined)
  );

  let colOff = 114300;
  let rowOff = 47625;
  let sizeEmu = 590550; // Default 62px x 62px for standard 2-row Buyo banner

  if (isCustomSize && sheetCfg) {
    const sizePx = Math.min(136, Math.max(56, Math.round(sheetCfg.logoSizePx ?? 62)));
    sizeEmu = sizePx * EMU_PER_PX;
    const bannerEmu = Math.max(48, sheetCfg.bannerHeightPt ?? 54) * EMU_PER_PT;
    rowOff = Math.max(28575, Math.round((bannerEmu - sizeEmu) / 2));

    if (sheetCfg.wideFirstCol) {
      colOff = 114300; // 12px left margin on wide summary sheets
    } else {
      const colAPx = Math.round((sheetCfg.colAWidthChars ?? 12) * 7.5 + 5);
      colOff = Math.max(76200, Math.round(((colAPx - sizePx) / 2) * EMU_PER_PX));
    }
  }

  const geometryPreset = sheetCfg?.circularLogo ? 'ellipse' : 'rect';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<xdr:oneCellAnchor>` +
    `<xdr:from><xdr:col>0</xdr:col><xdr:colOff>${colOff}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${rowOff}</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${sizeEmu}" cy="${sizeEmu}"/>` +
    `<xdr:pic>` +
    `<xdr:nvPicPr>` +
    `<xdr:cNvPr id="${drawingId + 1}" name="Buyo Logo" descr="Buyo App Icon"/>` +
    `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>` +
    `</xdr:nvPicPr>` +
    `<xdr:blipFill>` +
    `<a:blip r:embed="rId1"/>` +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</xdr:blipFill>` +
    `<xdr:spPr>` +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${sizeEmu}" cy="${sizeEmu}"/></a:xfrm>` +
    `<a:prstGeom prst="${geometryPreset}"><a:avLst/></a:prstGeom>` +
    `</xdr:spPr>` +
    `</xdr:pic>` +
    `<xdr:clientData/>` +
    `</xdr:oneCellAnchor>` +
    `</xdr:wsDr>`
  );
};

const buildLogoDrawingRelsXml = (): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/>` +
  `</Relationships>`;

const appendRelationshipToSheetRels = (
  existingRelsXml: string | null,
  drawingTarget: string
): { relsXml: string; rId: string } => {
  if (!existingRelsXml) {
    const rId = 'rId1';
    const relsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="${drawingTarget}"/>` +
      `</Relationships>`;
    return { relsXml, rId };
  }

  let maxId = 0;
  const idMatches = existingRelsXml.matchAll(/Id="rId(\d+)"/g);
  for (const m of idMatches) {
    const num = Number(m[1]);
    if (num > maxId) maxId = num;
  }
  const rId = `rId${maxId + 1}`;
  const relTag = `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="${drawingTarget}"/>`;
  const relsXml = existingRelsXml.replace('</Relationships>', `${relTag}</Relationships>`);
  return { relsXml, rId };
};

/**
 * Post-processes an .xlsx Uint8Array generated by xlsx-js-style to inject strict OOXML
 * Apple-grade workbook enhancements: embedded app logo, crisp gridless canvas, true freeze panes,
 * subtle sheet tab colors, fit-to-1-page-wide landscape print setup, and workbook metadata.
 */
export const enhanceXlsxWithAppleOoxml = (
  rawXlsx: Uint8Array,
  options: AppleWorkbookEnhancementOptions
): Uint8Array => {
  const files = unzipSync(rawXlsx);
  const hasLogo = Boolean(options.logoPng && options.logoPng.length > 8);

  if (hasLogo && options.logoPng) {
    files['xl/media/logo.png'] = options.logoPng;
  }

  const drawingOverrides: string[] = [];

  options.sheets.forEach((sheetCfg, idx) => {
    const sheetNum = idx + 1;
    const sheetPath = `xl/worksheets/sheet${sheetNum}.xml`;
    const sheetBytes = files[sheetPath];
    if (!sheetBytes) return;

    let xml = textDecoder.decode(sheetBytes);

    // 1. <sheetPr> with tabColor + fitToPage (must precede <dimension>)
    const sheetPrParts: string[] = [];
    if (sheetCfg.tabColorRgb) {
      const cleanHex = sheetCfg.tabColorRgb.replace(/^#/, '').toUpperCase();
      sheetPrParts.push(`<tabColor rgb="FF${cleanHex}"/>`);
    }
    if (sheetCfg.landscape !== false) {
      sheetPrParts.push(`<pageSetUpPr fitToPage="1"/>`);
    }
    if (sheetPrParts.length > 0 && !xml.includes('<sheetPr')) {
      xml = xml.replace('<dimension', `<sheetPr>${sheetPrParts.join('')}</sheetPr><dimension`);
    }

    // 2. <sheetViews> with showGridLines="0" and strict OOXML freeze pane
    const showGridAttr = sheetCfg.hideGridLines !== false ? ' showGridLines="0"' : '';
    const tabSelectedAttr = idx === 0 ? ' tabSelected="1"' : '';
    const freezeRow = sheetCfg.freezeRow && sheetCfg.freezeRow > 0 ? sheetCfg.freezeRow : 0;
    let sheetViewInner = '';
    if (freezeRow > 0) {
      const firstScrollRow = freezeRow + 1;
      const anchor = `A${firstScrollRow}`;
      sheetViewInner =
        `<pane ySplit="${freezeRow}" topLeftCell="${anchor}" activePane="bottomLeft" state="frozen"/>` +
        `<selection pane="bottomLeft" activeCell="${anchor}" sqref="${anchor}"/>`;
    } else {
      sheetViewInner = `<selection activeCell="A1" sqref="A1"/>`;
    }
    const newSheetViews = `<sheetViews><sheetView${tabSelectedAttr} workbookViewId="0"${showGridAttr}>${sheetViewInner}</sheetView></sheetViews>`;
    xml = xml.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, newSheetViews);

    // 3. <pageMargins>, <pageSetup>, <headerFooter> (ECMA-376: must precede <ignoredErrors>)
    const footerLeft = escapeXml(sheetCfg.footerLeft || 'Buyo • Gọn việc trọn nhịp');
    const printXml =
      `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
      `<pageSetup orientation="${sheetCfg.landscape !== false ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0" paperSize="9"/>` +
      `<headerFooter><oddFooter>&amp;L${footerLeft}&amp;RTrang &amp;P / &amp;N</oddFooter></headerFooter>`;

    if (xml.includes('<ignoredErrors>')) {
      xml = xml.replace('<ignoredErrors>', `${printXml}<ignoredErrors>`);
    } else {
      xml = xml.replace('</worksheet>', `${printXml}</worksheet>`);
    }

    // 4. <drawing r:id="..."/> (ECMA-376: must follow <ignoredErrors>, right before </worksheet>)
    if (hasLogo && sheetCfg.embedLogo !== false) {
      const drawingPath = `xl/drawings/drawing${sheetNum}.xml`;
      const drawingRelsPath = `xl/drawings/_rels/drawing${sheetNum}.xml.rels`;
      const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`;

      files[drawingPath] = textEncoder.encode(buildLogoDrawingXml(sheetNum, sheetCfg));
      files[drawingRelsPath] = textEncoder.encode(buildLogoDrawingRelsXml());

      const existingRels = files[sheetRelsPath] ? textDecoder.decode(files[sheetRelsPath]) : null;
      const { relsXml, rId } = appendRelationshipToSheetRels(
        existingRels,
        `../drawings/drawing${sheetNum}.xml`
      );
      files[sheetRelsPath] = textEncoder.encode(relsXml);

      xml = xml.replace('</worksheet>', `<drawing r:id="${rId}"/></worksheet>`);
      drawingOverrides.push(
        `<Override PartName="/xl/drawings/drawing${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
      );
    }

    files[sheetPath] = textEncoder.encode(xml);
  });

  // 5. Register drawing overrides & ensure png default in [Content_Types].xml
  if (files['[Content_Types].xml']) {
    let ctXml = textDecoder.decode(files['[Content_Types].xml']);
    if (hasLogo && !ctXml.includes('Extension="png"')) {
      ctXml = ctXml.replace('</Types>', `<Default Extension="png" ContentType="image/png"/></Types>`);
    }
    if (drawingOverrides.length > 0) {
      ctXml = ctXml.replace('</Types>', `${drawingOverrides.join('')}</Types>`);
    }
    files['[Content_Types].xml'] = textEncoder.encode(ctXml);
  }

  // 6. Polish workbook core metadata (Creator / Title)
  if (files['docProps/core.xml']) {
    let coreXml = textDecoder.decode(files['docProps/core.xml']);
    if (coreXml.includes('<dc:creator>')) {
      coreXml = coreXml.replace(/<dc:creator>[\s\S]*?<\/dc:creator>/, '<dc:creator>Buyo</dc:creator>');
    }
    if (options.title) {
      const safeTitle = escapeXml(options.title);
      if (coreXml.includes('<dc:title>')) {
        coreXml = coreXml.replace(/<dc:title>[\s\S]*?<\/dc:title>/, `<dc:title>${safeTitle}</dc:title>`);
      } else {
        coreXml = coreXml.replace('</cp:coreProperties>', `<dc:title>${safeTitle}</dc:title></cp:coreProperties>`);
      }
    }
    files['docProps/core.xml'] = textEncoder.encode(coreXml);
  }

  return zipSync(files, { level: 6 });
};

/**
 * Triggers a clean browser download for an enhanced .xlsx Uint8Array.
 */
export const triggerXlsxDownload = (bytes: Uint8Array, fileName: string): void => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 1000);
};
