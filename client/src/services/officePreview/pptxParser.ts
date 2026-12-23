/**
 * Buyo PowerPoint OOXML Slide Canvas Parser
 * Parses PresentationML (pptx / pptm / ppsx / potx) into real aspect-ratio slide canvases
 * with positioned shapes, textboxes, embedded images (Blob URLs), tables, theme colors,
 * backgrounds, and speaker notes.
 */

import JSZip from 'jszip';
import { containsDangerousXmlConstructs } from './officeSecurity';
import type {
  PptxDeckPreview,
  PptxParagraph,
  PptxSlideCanvas,
  PptxSlideElement,
  PptxTableCell,
  PptxTextRun,
  PreviewDiagnostic,
} from './types';

const MAX_SLIDES = 80;
const EMU_PER_POINT = 12700;
const DEFAULT_SLIDE_WIDTH_EMU = 12192000; // 16:9 (13.333 in = 960pt)
const DEFAULT_SLIDE_HEIGHT_EMU = 6858000; // 7.5 in = 540pt

const SAFE_IMAGE_MIMES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#111827',
  tx1: '#111827',
  lt1: '#FFFFFF',
  bg1: '#FFFFFF',
  dk2: '#1F2937',
  tx2: '#374151',
  lt2: '#F3F4F6',
  bg2: '#F3F4F6',
  accent1: '#2563EB',
  accent2: '#EA580C',
  accent3: '#6B7280',
  accent4: '#CA8A04',
  accent5: '#0284C7',
  accent6: '#16A34A',
  hlink: '#2563EB',
};

interface XmlNodeLike {
  localName: string;
  children: XmlNodeLike[];
  textContent: string | null;
  getAttribute(name: string): string | null;
  getAttributeNS?(ns: string, localName: string): string | null;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Lightweight zero-dependency XML tree fallback for Node/Worker environments
 * where browser DOMParser is unavailable. Linear O(n) scan (zero ReDoS risk).
 */
function parseXmlFallback(xmlText: string): XmlNodeLike | null {
  const root: XmlNodeLike = {
    localName: '#document',
    children: [],
    textContent: '',
    getAttribute: () => null,
  };
  const stack: XmlNodeLike[] = [root];
  let i = 0;
  const len = xmlText.length;

  while (i < len) {
    const lt = xmlText.indexOf('<', i);
    if (lt === -1) {
      const tail = xmlText.slice(i);
      if (tail && stack.length > 1) {
        stack[stack.length - 1].textContent =
          (stack[stack.length - 1].textContent || '') + decodeXmlEntities(tail);
      }
      break;
    }

    if (lt > i && stack.length > 1) {
      const textChunk = xmlText.slice(i, lt);
      stack[stack.length - 1].textContent =
        (stack[stack.length - 1].textContent || '') + decodeXmlEntities(textChunk);
    }

    // Skip processing instructions <?...?> or comments <!--...-->
    if (xmlText.startsWith('<?', lt)) {
      const endPi = xmlText.indexOf('?>', lt + 2);
      if (endPi === -1) break;
      i = endPi + 2;
      continue;
    }
    if (xmlText.startsWith('<!--', lt)) {
      const endC = xmlText.indexOf('-->', lt + 4);
      if (endC === -1) break;
      i = endC + 3;
      continue;
    }

    const gt = xmlText.indexOf('>', lt + 1);
    if (gt === -1) break;

    const rawTag = xmlText.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!rawTag) continue;
    if (rawTag.startsWith('/')) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const inner = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = inner.search(/[\s\t\r\n]/);
    const fullName = spaceIdx === -1 ? inner : inner.slice(0, spaceIdx);
    const colonIdx = fullName.indexOf(':');
    const localName = colonIdx >= 0 ? fullName.slice(colonIdx + 1) : fullName;

    const attrs = new Map<string, string>();
    if (spaceIdx !== -1) {
      let aPos = spaceIdx + 1;
      while (aPos < inner.length) {
        while (aPos < inner.length && /\s/.test(inner[aPos])) aPos++;
        const eqIdx = inner.indexOf('=', aPos);
        if (eqIdx === -1) break;
        const attrName = inner.slice(aPos, eqIdx).trim();
        let valPos = eqIdx + 1;
        while (valPos < inner.length && /\s/.test(inner[valPos])) valPos++;
        const quote = inner[valPos];
        if (quote !== '"' && quote !== "'") break;
        const endQuote = inner.indexOf(quote, valPos + 1);
        if (endQuote === -1) break;
        const val = decodeXmlEntities(inner.slice(valPos + 1, endQuote));
        attrs.set(attrName, val);
        const cIdx = attrName.indexOf(':');
        if (cIdx >= 0) attrs.set(attrName.slice(cIdx + 1), val);
        aPos = endQuote + 1;
      }
    }

    const node: XmlNodeLike = {
      localName,
      children: [],
      textContent: '',
      getAttribute: (name: string) => attrs.get(name) ?? null,
      getAttributeNS: (_ns: string, ln: string) => attrs.get(ln) ?? null,
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root.children.length > 0 ? root : null;
}

function safeParseXml(xmlText: string): XmlNodeLike | null {
  if (!xmlText || containsDangerousXmlConstructs(xmlText)) {
    throw new Error('SECURITY_BLOCKED_XXE');
  }
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) return null;
    return doc.documentElement as unknown as XmlNodeLike;
  }
  return parseXmlFallback(xmlText);
}

function getLocalChildren(parent: XmlNodeLike, localName: string): XmlNodeLike[] {
  const out: XmlNodeLike[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) out.push(child);
  }
  return out;
}

function findFirstLocal(parent: XmlNodeLike, localName: string): XmlNodeLike | null {
  const queue: XmlNodeLike[] = [parent];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur !== parent && cur.localName === localName) return cur;
    for (let i = 0; i < cur.children.length; i++) {
      queue.push(cur.children[i]);
    }
  }
  return null;
}

function findAllLocal(parent: XmlNodeLike, localName: string): XmlNodeLike[] {
  const out: XmlNodeLike[] = [];
  const walk = (node: XmlNodeLike) => {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child.localName === localName) out.push(child);
      walk(child);
    }
  };
  walk(parent);
  return out;
}

function resolveColorNode(
  container: XmlNodeLike | null,
  themeColors: Record<string, string>
): string | undefined {
  if (!container) return undefined;
  const srgb = findFirstLocal(container, 'srgbClr');
  if (srgb) {
    const val = srgb.getAttribute('val');
    if (val && /^[0-9a-fA-F]{6}$/.test(val)) return `#${val}`;
  }
  const scheme = findFirstLocal(container, 'schemeClr');
  if (scheme) {
    const val = scheme.getAttribute('val') || '';
    return themeColors[val] || DEFAULT_THEME_COLORS[val];
  }
  return undefined;
}

function resolveZipRelativePath(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) return cleanTarget.slice(1);
  const parts = [...baseDir.split('/').filter(Boolean), ...cleanTarget.split('/').filter(Boolean)];
  const resolved: string[] = [];
  for (const seg of parts) {
    if (seg === '.') continue;
    if (seg === '..') resolved.pop();
    else resolved.push(seg);
  }
  return resolved.join('/');
}

async function parseRelsMap(zip: JSZip, relsPath: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const file = zip.file(relsPath);
  if (!file) return map;
  const xml = await file.async('string');
  const doc = safeParseXml(xml);
  if (!doc) return map;
  const rels = findAllLocal(doc, 'Relationship');
  for (const rel of rels) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const targetMode = rel.getAttribute('TargetMode');
    if (id && target && targetMode !== 'External') {
      map.set(id, target);
    }
  }
  return map;
}

async function extractThemeColors(zip: JSZip): Promise<Record<string, string>> {
  const colors: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  const themeFile = zip.file('ppt/theme/theme1.xml');
  if (!themeFile) return colors;
  try {
    const xml = await themeFile.async('string');
    const doc = safeParseXml(xml);
    if (!doc) return colors;
    const clrScheme = findFirstLocal(doc, 'clrScheme');
    if (!clrScheme) return colors;
    for (let i = 0; i < clrScheme.children.length; i++) {
      const slot = clrScheme.children[i];
      const slotName = slot.localName;
      const srgb = findFirstLocal(slot, 'srgbClr');
      const sysClr = findFirstLocal(slot, 'sysClr');
      const hex = srgb?.getAttribute('val') || sysClr?.getAttribute('lastClr');
      if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
        colors[slotName] = `#${hex}`;
      }
    }
    colors.tx1 = colors.dk1;
    colors.bg1 = colors.lt1;
    colors.tx2 = colors.dk2;
    colors.bg2 = colors.lt2;
  } catch {
    // Keep defaults if theme XML is missing/malformed
  }
  return colors;
}

function parseTextBody(
  txBody: XmlNodeLike,
  themeColors: Record<string, string>
): PptxParagraph[] {
  const paragraphs: PptxParagraph[] = [];
  const pNodes = getLocalChildren(txBody, 'p');

  for (const pNode of pNodes) {
    const pPr = getLocalChildren(pNode, 'pPr')[0] || null;
    const algnAttr = pPr?.getAttribute('algn') || '';
    let align: PptxParagraph['align'];
    if (algnAttr === 'ctr') align = 'center';
    else if (algnAttr === 'r') align = 'right';
    else if (algnAttr === 'just') align = 'justify';
    else if (algnAttr === 'l') align = 'left';

    const lvl = Number(pPr?.getAttribute('lvl') || 0);
    const hasBuNone = Boolean(pPr && findFirstLocal(pPr, 'buNone'));
    const hasBuChar = Boolean(
      pPr && (findFirstLocal(pPr, 'buChar') || findFirstLocal(pPr, 'buAutoNum'))
    );
    const bullet = !hasBuNone && (hasBuChar || lvl > 0);

    const runs: PptxTextRun[] = [];
    for (let i = 0; i < pNode.children.length; i++) {
      const child = pNode.children[i];
      if (child.localName === 'r') {
        const rPr = getLocalChildren(child, 'rPr')[0] || null;
        const tNode = getLocalChildren(child, 't')[0];
        const text = tNode?.textContent ?? '';
        if (!text) continue;

        const szAttr = rPr?.getAttribute('sz');
        const fontSizePt = szAttr ? Math.max(8, Math.min(96, Number(szAttr) / 100)) : undefined;
        const solidFill = rPr ? getLocalChildren(rPr, 'solidFill')[0] || null : null;
        const color = resolveColorNode(solidFill, themeColors);
        const latin = rPr ? getLocalChildren(rPr, 'latin')[0] || null : null;
        const fontFamily = latin?.getAttribute('typeface') || undefined;

        runs.push({
          text,
          bold: rPr?.getAttribute('b') === '1' || rPr?.getAttribute('b') === 'true',
          italic: rPr?.getAttribute('i') === '1' || rPr?.getAttribute('i') === 'true',
          underline: Boolean(rPr?.getAttribute('u') && rPr.getAttribute('u') !== 'none'),
          color,
          fontSizePt,
          fontFamily,
        });
      } else if (child.localName === 'br') {
        runs.push({ text: '\n' });
      } else if (child.localName === 'fld') {
        const tNode = getLocalChildren(child, 't')[0];
        if (tNode?.textContent) runs.push({ text: tNode.textContent });
      }
    }

    if (runs.length > 0) {
      paragraphs.push({ runs, align, bullet, level: lvl });
    }
  }

  return paragraphs;
}

function parseTransformPct(
  xfrm: XmlNodeLike | null,
  slideW: number,
  slideH: number
): { xPct: number; yPct: number; wPct: number; hPct: number; rotDeg?: number } | null {
  if (!xfrm) return null;
  const off = getLocalChildren(xfrm, 'off')[0];
  const ext = getLocalChildren(xfrm, 'ext')[0];
  if (!off || !ext) return null;
  const x = Number(off.getAttribute('x') || 0);
  const y = Number(off.getAttribute('y') || 0);
  const cx = Number(ext.getAttribute('cx') || 0);
  const cy = Number(ext.getAttribute('cy') || 0);
  if (cx <= 0 || cy <= 0) return null;

  const rotAttr = xfrm.getAttribute('rot');
  const rotDeg = rotAttr ? Number(rotAttr) / 60000 : undefined;

  return {
    xPct: (x / slideW) * 100,
    yPct: (y / slideH) * 100,
    wPct: (cx / slideW) * 100,
    hPct: (cy / slideH) * 100,
    rotDeg: rotDeg && Math.abs(rotDeg) > 0.2 ? rotDeg : undefined,
  };
}

function parseTableElement(
  tbl: XmlNodeLike,
  themeColors: Record<string, string>
): PptxTableCell[][] {
  const rows: PptxTableCell[][] = [];
  const trNodes = getLocalChildren(tbl, 'tr');
  for (const tr of trNodes) {
    const rowCells: PptxTableCell[] = [];
    const tcNodes = getLocalChildren(tr, 'tc');
    for (const tc of tcNodes) {
      if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') {
        continue;
      }
      const gridSpan = Number(tc.getAttribute('gridSpan') || 1);
      const rowSpan = Number(tc.getAttribute('rowSpan') || 1);
      const tcPr = getLocalChildren(tc, 'tcPr')[0] || null;
      const fill = tcPr ? getLocalChildren(tcPr, 'solidFill')[0] || null : null;
      const bgColor = resolveColorNode(fill, themeColors);

      const txBody = getLocalChildren(tc, 'txBody')[0];
      const paragraphs = txBody ? parseTextBody(txBody, themeColors) : [];
      const text = paragraphs
        .map((p) => p.runs.map((r) => r.text).join(''))
        .join('\n')
        .trim();
      const firstRun = paragraphs[0]?.runs[0];

      rowCells.push({
        text,
        colSpan: gridSpan > 1 ? gridSpan : undefined,
        rowSpan: rowSpan > 1 ? rowSpan : undefined,
        bgColor,
        color: firstRun?.color,
        bold: firstRun?.bold,
        align: paragraphs[0]?.align === 'justify' ? 'left' : paragraphs[0]?.align,
      });
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }
  return rows;
}

export async function parsePptxBuffer(
  buffer: ArrayBuffer,
  hasMacros: boolean
): Promise<PptxDeckPreview> {
  const startedAt = performance.now();
  const zip = await JSZip.loadAsync(buffer);
  const objectUrls: string[] = [];
  const diagnostics: PreviewDiagnostic[] = [];
  const themeColors = await extractThemeColors(zip);

  // 1. Read presentation.xml for exact slide size & ordered slide list
  let slideW = DEFAULT_SLIDE_WIDTH_EMU;
  let slideH = DEFAULT_SLIDE_HEIGHT_EMU;
  let orderedSlidePaths: string[] = [];

  const presFile = zip.file('ppt/presentation.xml');
  if (presFile) {
    const presXml = await presFile.async('string');
    const presDoc = safeParseXml(presXml);
    if (presDoc) {
      const sldSz = findFirstLocal(presDoc, 'sldSz');
      if (sldSz) {
        const cx = Number(sldSz.getAttribute('cx') || 0);
        const cy = Number(sldSz.getAttribute('cy') || 0);
        if (cx > 0 && cy > 0) {
          slideW = cx;
          slideH = cy;
        }
      }
      const presRels = await parseRelsMap(zip, 'ppt/_rels/presentation.xml.rels');
      const sldIds = findAllLocal(presDoc, 'sldId');
      for (const sldId of sldIds) {
        const rId =
          sldId.getAttribute('r:id') ||
          sldId.getAttributeNS?.(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'id'
          );
        if (rId && presRels.has(rId)) {
          orderedSlidePaths.push(resolveZipRelativePath('ppt', presRels.get(rId)!));
        }
      }
    }
  }

  // Fallback: discover ppt/slides/slideN.xml numerically if presentation.xml lacked sldIdLst
  if (orderedSlidePaths.length === 0) {
    orderedSlidePaths = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });
  }

  const totalSlideCount = orderedSlidePaths.length;
  if (totalSlideCount > MAX_SLIDES) {
    diagnostics.push({
      code: 'PPTX_SLIDE_LIMIT',
      severity: 'info',
      message: `Đang hiển thị ${MAX_SLIDES}/${totalSlideCount} slide đầu tiên để tối ưu bộ nhớ.`,
    });
    orderedSlidePaths = orderedSlidePaths.slice(0, MAX_SLIDES);
  }

  const slideWidthPt = Math.round(slideW / EMU_PER_POINT);
  const slideHeightPt = Math.round(slideH / EMU_PER_POINT);
  const aspectRatio = slideW / slideH;

  let detectedAdvancedVisuals = false;
  const mediaUrlCache = new Map<string, string>();

  const loadMediaObjectUrl = async (zipPath: string): Promise<string | undefined> => {
    if (mediaUrlCache.has(zipPath)) return mediaUrlCache.get(zipPath);
    const ext = zipPath.split('.').pop()?.toLowerCase() || '';
    const mime = SAFE_IMAGE_MIMES[ext];
    if (!mime) return undefined; // Blocks SVG/EMF/WMF safely
    const mediaFile = zip.file(zipPath);
    if (!mediaFile) return undefined;
    const u8 = await mediaFile.async('uint8array');
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    mediaUrlCache.set(zipPath, url);
    objectUrls.push(url);
    return url;
  };

  const slides: PptxSlideCanvas[] = [];

  for (let idx = 0; idx < orderedSlidePaths.length; idx++) {
    const slidePath = orderedSlidePaths[idx];
    const slideFile = zip.file(slidePath);
    if (!slideFile) continue;

    const slideXml = await slideFile.async('string');
    const slideDoc = safeParseXml(slideXml);
    if (!slideDoc) continue;

    const slideFileName = slidePath.split('/').pop() || '';
    const slideDir = slidePath.slice(0, Math.max(0, slidePath.lastIndexOf('/')));
    const relsMap = await parseRelsMap(zip, `${slideDir}/_rels/${slideFileName}.rels`);

    // Background color or image
    let backgroundColor: string | undefined;
    let backgroundImageUrl: string | undefined;
    const bgNode = findFirstLocal(slideDoc, 'bg');
    if (bgNode) {
      const solidFill = findFirstLocal(bgNode, 'solidFill');
      backgroundColor = resolveColorNode(solidFill, themeColors);
      const blip = findFirstLocal(bgNode, 'blip');
      const rEmbed =
        blip?.getAttribute('r:embed') ||
        blip?.getAttributeNS?.(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'embed'
        );
      if (rEmbed && relsMap.has(rEmbed)) {
        const mediaPath = resolveZipRelativePath(slideDir, relsMap.get(rEmbed)!);
        backgroundImageUrl = await loadMediaObjectUrl(mediaPath);
      }
    }

    const spTree = findFirstLocal(slideDoc, 'spTree');
    const elements: PptxSlideElement[] = [];
    let zIndex = 1;

    if (spTree) {
      for (let i = 0; i < spTree.children.length; i++) {
        const node = spTree.children[i];
        const tag = node.localName;

        if (tag === 'sp') {
          const spPr = getLocalChildren(node, 'spPr')[0] || null;
          const xfrm = spPr ? getLocalChildren(spPr, 'xfrm')[0] || null : null;
          const pos = parseTransformPct(xfrm, slideW, slideH);
          const txBody = getLocalChildren(node, 'txBody')[0] || null;
          const paragraphs = txBody ? parseTextBody(txBody, themeColors) : [];

          const solidFill = spPr ? getLocalChildren(spPr, 'solidFill')[0] || null : null;
          const fillColor = resolveColorNode(solidFill, themeColors);
          const ln = spPr ? getLocalChildren(spPr, 'ln')[0] || null : null;
          const lnFill = ln ? getLocalChildren(ln, 'solidFill')[0] || null : null;
          const strokeColor = resolveColorNode(lnFill, themeColors);
          const prstGeom = spPr ? getLocalChildren(spPr, 'prstGeom')[0] || null : null;
          const prst = prstGeom?.getAttribute('prst') || '';

          if (paragraphs.length === 0 && !fillColor && !strokeColor) continue;

          // If placeholder lacks explicit xfrm (inherited from slideLayout), assign sensible flow slot
          const fallbackRect = pos || {
            xPct: 6,
            yPct: Math.min(76, 8 + elements.length * 16),
            wPct: 88,
            hPct: 18,
          };

          elements.push({
            id: `s${idx + 1}-sp-${zIndex}`,
            kind: paragraphs.length > 0 ? 'text' : 'shape',
            ...fallbackRect,
            zIndex: zIndex++,
            fillColor,
            strokeColor,
            strokeWidthPx: strokeColor ? 1.5 : undefined,
            borderRadiusPx:
              prst === 'roundRect' ? 10 : prst === 'ellipse' ? 9999 : undefined,
            paragraphs: paragraphs.length > 0 ? paragraphs : undefined,
          });
        } else if (tag === 'pic') {
          const spPr = getLocalChildren(node, 'spPr')[0] || null;
          const xfrm = spPr ? getLocalChildren(spPr, 'xfrm')[0] || null : null;
          const pos = parseTransformPct(xfrm, slideW, slideH);
          const blip = findFirstLocal(node, 'blip');
          const rEmbed =
            blip?.getAttribute('r:embed') ||
            blip?.getAttributeNS?.(
              'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
              'embed'
            );
          if (pos && rEmbed && relsMap.has(rEmbed)) {
            const mediaPath = resolveZipRelativePath(slideDir, relsMap.get(rEmbed)!);
            const imageUrl = await loadMediaObjectUrl(mediaPath);
            if (imageUrl) {
              const cNvPr = findFirstLocal(node, 'cNvPr');
              elements.push({
                id: `s${idx + 1}-pic-${zIndex}`,
                kind: 'image',
                ...pos,
                zIndex: zIndex++,
                imageUrl,
                imageAlt: cNvPr?.getAttribute('descr') || cNvPr?.getAttribute('name') || 'Hình ảnh slide',
              });
            }
          }
        } else if (tag === 'graphicFrame') {
          const xfrm = getLocalChildren(node, 'xfrm')[0] || null;
          const pos = parseTransformPct(xfrm, slideW, slideH);
          const tbl = findFirstLocal(node, 'tbl');
          if (pos && tbl) {
            const tableRows = parseTableElement(tbl, themeColors);
            if (tableRows.length > 0) {
              elements.push({
                id: `s${idx + 1}-tbl-${zIndex}`,
                kind: 'table',
                ...pos,
                zIndex: zIndex++,
                tableRows,
              });
            }
          } else {
            detectedAdvancedVisuals = true;
          }
        }
      }
    }

    // Speaker notes (optional)
    let notesText: string | undefined;
    for (const [, target] of relsMap.entries()) {
      if (target.toLowerCase().includes('notesslide')) {
        const notesPath = resolveZipRelativePath(slideDir, target);
        const notesFile = zip.file(notesPath);
        if (notesFile) {
          try {
            const notesXml = await notesFile.async('string');
            const notesDoc = safeParseXml(notesXml);
            if (notesDoc) {
              const tNodes = findAllLocal(notesDoc, 't');
              const joined = tNodes
                .map((t) => t.textContent || '')
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              if (joined) notesText = joined;
            }
          } catch {
            // ignore broken notes
          }
        }
        break;
      }
    }

    slides.push({
      slideNum: idx + 1,
      widthPt: slideWidthPt,
      heightPt: slideHeightPt,
      aspectRatio,
      backgroundColor: backgroundColor || '#FFFFFF',
      backgroundImageUrl,
      elements,
      notesText,
    });
  }

  if (detectedAdvancedVisuals) {
    diagnostics.push({
      code: 'PPTX_ADVANCED_OBJECTS',
      severity: 'info',
      message:
        'Bài thuyết trình có biểu đồ, SmartArt hoặc hiệu ứng nâng cao chưa dựng đầy đủ cục bộ. Tải tệp về để xem toàn vẹn trong PowerPoint.',
    });
  }

  return {
    kind: 'powerpoint',
    engine: 'ooxml-slide-canvas',
    fidelity: 'office_compatible',
    slideWidthPt,
    slideHeightPt,
    aspectRatio,
    slides,
    hasMacros,
    fileSizeBytes: buffer.byteLength,
    parseTimeMs: Math.round(performance.now() - startedAt),
    diagnostics,
    objectUrls,
  };
}
