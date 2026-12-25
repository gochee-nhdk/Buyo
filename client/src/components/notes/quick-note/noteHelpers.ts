import {
  QuickNoteColor,
  QuickNoteBackgroundStyle,
  NoteImageAttachment,
  VALID_NOTE_COLORS,
  VALID_NOTE_BACKGROUND_STYLES,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
} from '@/types/workspace';
import { htmlToPlainText, sanitizeChecklistContent } from '@/lib/htmlText';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { attachmentService } from '@/services/attachmentService';
import { linkifyContainerDom, linkifyNoteHtml } from './noteRichEntities';

export {
  VALID_NOTE_COLORS,
  VALID_NOTE_BACKGROUND_STYLES,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
};

export const NOTE_COLOR_ORDER: readonly QuickNoteColor[] = [
  'none',
  'amber',
  'blue',
  'emerald',
  'purple',
  'rose',
] as const;

export interface NoteBackgroundStyleMeta {
  id: QuickNoteBackgroundStyle;
  label: string;
  description: string;
  group: 'paper' | 'creative';
}

export const NOTE_BACKGROUND_STYLES: readonly NoteBackgroundStyleMeta[] = [
  {
    id: 'plain',
    label: 'Không nền',
    description: 'Bề mặt trơn thuần khiết, tập trung tối đa vào nội dung ghi chú',
    group: 'paper',
  },
  {
    id: 'dot-grid',
    label: 'Chấm bi',
    description: 'Lưới chấm mảnh kiểu Bullet Journal, tự mở khoảng thoáng dưới tiêu đề',
    group: 'paper',
  },
  {
    id: 'ruled',
    label: 'Kẻ ngang',
    description: 'Dòng kẻ giấy sổ thanh mảnh khớp nhịp chữ, gọn thoáng phần đầu trang',
    group: 'paper',
  },
  {
    id: 'graph',
    label: 'Ô ly',
    description: 'Lưới ô vuông kiến trúc tinh tế kèm đường chia cụm mờ nhẹ',
    group: 'paper',
  },
  {
    id: 'linen',
    label: 'Giấy mịn',
    description: 'Chất giấy cotton hữu cơ êm mắt cùng độ sâu viền nhẹ nhàng',
    group: 'paper',
  },
  {
    id: 'aurora',
    label: 'Cực quang',
    description: 'Ánh màu pastel 3 điểm nhẹ nhàng quanh viền, giữ vùng đọc luôn sắc nét',
    group: 'creative',
  },
  {
    id: 'editorial',
    label: 'Khung viền',
    description: 'Khung mảnh phong cách biên tập kèm dấu góc tối giản cân đối',
    group: 'creative',
  },
  {
    id: 'botanical',
    label: 'Sóng lụa',
    description: 'Đường cong sóng lụa tối giản ở góc trang, tinh tế và dễ đọc',
    group: 'creative',
  },
] as const;

export const NOTE_BACKGROUND_CLASS_MAP: Record<QuickNoteBackgroundStyle, string> = {
  plain: 'apple-note-bg-plain',
  'dot-grid': 'apple-note-bg-dot-grid',
  ruled: 'apple-note-bg-ruled',
  graph: 'apple-note-bg-graph',
  linen: 'apple-note-bg-linen',
  aurora: 'apple-note-bg-aurora',
  editorial: 'apple-note-bg-editorial',
  botanical: 'apple-note-bg-botanical',
};

export function getNoteBackgroundClassName(style?: unknown): string {
  const safeStyle = resolveNoteBackgroundStyle(style);
  return NOTE_BACKGROUND_CLASS_MAP[safeStyle];
}

/**
 * Shared elevated Apple solid-surface pill classes for interactive controls floating
 * on top of tinted, aurora, or patterned note canvases (zero backdrop-filter cost).
 */
export const NOTE_CANVAS_ELEVATED_SURFACE =
  'bg-white/92 hover:bg-white border border-black/[0.09] shadow-[0_1px_2px_rgba(15,23,42,0.06),0_1px_1px_rgba(15,23,42,0.03)] dark:bg-[#2a2a30]/92 dark:hover:bg-[#34343c] dark:border-white/[0.13] dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]';

export const NOTE_CANVAS_ELEVATED_DOCK =
  'bg-white/92 dark:bg-[#2a2a30]/92 border border-black/[0.09] dark:border-white/[0.13] shadow-[0_2px_6px_rgba(15,23,42,0.07)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.4)]';

export const NOTE_CANVAS_ELEVATED_CHIP =
  'bg-white/92 dark:bg-[#26262c]/92 border border-black/[0.09] dark:border-white/[0.12] hover:border-black/[0.15] dark:hover:border-white/[0.2] shadow-[0_1px_2px_rgba(15,23,42,0.05)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.32)]';

export const COLOR_MAP: Record<
  QuickNoteColor,
  {
    label: string;
    bg: string;
    canvasBg: string;
    dot: string;
    activeRing: string;
    border: string;
    glow: string;
    accentRgb: string;
    accentAltRgb: string;
    selectedBorder: string;
    selectedBg: string;
    selectedTitle: string;
    hoverBorder: string;
    hoverBg: string;
    iconColor: string;
  }
> = {
  none: {
    label: 'không màu',
    bg: 'bg-slate-500/8 dark:bg-slate-400/12',
    canvasBg: 'bg-white dark:bg-[#1c1c1e]',
    dot: 'bg-white dark:bg-[#2c2c2e]',
    activeRing: 'ring-[#1d1d1f]/75 dark:ring-[#f5f5f7]/80',
    border: 'border-black/15 dark:border-white/20',
    glow: 'rgba(100,116,139,0.2)',
    accentRgb: '100, 116, 139',
    accentAltRgb: '148, 163, 184',
    selectedBorder: 'border-slate-500/45 dark:border-slate-400/50 shadow-[0_0_0_1px_rgba(100,116,139,0.28)]',
    selectedBg: 'bg-slate-500/10 dark:bg-slate-400/15',
    selectedTitle: 'text-[#1d1d1f] dark:text-[#f5f5f7]',
    hoverBorder: 'hover:border-slate-500/35',
    hoverBg: 'hover:bg-slate-500/6 dark:hover:bg-slate-400/10',
    iconColor: 'text-[#6e6e73] dark:text-[#a1a1a6]',
  },
  amber: {
    label: 'vàng hổ phách',
    bg: 'bg-amber-500/10 dark:bg-amber-400/15',
    canvasBg: 'bg-[#fffdf7] dark:bg-[#1a1814]',
    dot: 'bg-amber-500',
    activeRing: 'ring-amber-500 dark:ring-amber-400',
    border: 'border-amber-500/30',
    glow: 'rgba(245,158,11,0.25)',
    accentRgb: '217, 119, 6',
    accentAltRgb: '234, 88, 12',
    selectedBorder: 'border-amber-500/50 dark:border-amber-400/55 shadow-[0_0_0_1px_rgba(245,158,11,0.35)]',
    selectedBg: 'bg-amber-500/12 dark:bg-amber-400/18',
    selectedTitle: 'text-amber-950 dark:text-amber-200',
    hoverBorder: 'hover:border-amber-500/40',
    hoverBg: 'hover:bg-amber-500/6 dark:hover:bg-amber-400/10',
    iconColor: 'text-amber-500',
  },
  blue: {
    label: 'xanh dương',
    bg: 'bg-[#0071e3]/10 dark:bg-[#2997ff]/15',
    canvasBg: 'bg-[#f7fbff] dark:bg-[#141820]',
    dot: 'bg-[#0071e3]',
    activeRing: 'ring-[#0071e3] dark:ring-[#2997ff]',
    border: 'border-[#0071e3]/30',
    glow: 'rgba(0,113,227,0.25)',
    accentRgb: '0, 113, 227',
    accentAltRgb: '56, 189, 248',
    selectedBorder: 'border-[#0071e3]/50 dark:border-[#2997ff]/55 shadow-[0_0_0_1px_rgba(0,113,227,0.35)]',
    selectedBg: 'bg-[#0071e3]/12 dark:bg-[#2997ff]/18',
    selectedTitle: 'text-[#004f9e] dark:text-[#70b5ff]',
    hoverBorder: 'hover:border-[#0071e3]/40',
    hoverBg: 'hover:bg-[#0071e3]/6 dark:hover:bg-[#2997ff]/10',
    iconColor: 'text-[#0071e3] dark:text-[#2997ff]',
  },
  emerald: {
    label: 'xanh ngọc',
    bg: 'bg-emerald-500/10 dark:bg-emerald-400/15',
    canvasBg: 'bg-[#f6fdf9] dark:bg-[#131c18]',
    dot: 'bg-emerald-500',
    activeRing: 'ring-emerald-500 dark:ring-emerald-400',
    border: 'border-emerald-500/30',
    glow: 'rgba(16,185,129,0.25)',
    accentRgb: '16, 185, 129',
    accentAltRgb: '20, 184, 166',
    selectedBorder: 'border-emerald-500/50 dark:border-emerald-400/55 shadow-[0_0_0_1px_rgba(16,185,129,0.35)]',
    selectedBg: 'bg-emerald-500/12 dark:bg-emerald-400/18',
    selectedTitle: 'text-emerald-950 dark:text-emerald-200',
    hoverBorder: 'hover:border-emerald-500/40',
    hoverBg: 'hover:bg-emerald-500/6 dark:hover:bg-emerald-400/10',
    iconColor: 'text-emerald-500 dark:text-emerald-400',
  },
  purple: {
    label: 'tím',
    bg: 'bg-purple-500/10 dark:bg-purple-400/15',
    canvasBg: 'bg-[#faf8ff] dark:bg-[#191622]',
    dot: 'bg-purple-500',
    activeRing: 'ring-purple-500 dark:ring-purple-400',
    border: 'border-purple-500/30',
    glow: 'rgba(139,92,246,0.25)',
    accentRgb: '139, 92, 246',
    accentAltRgb: '192, 132, 252',
    selectedBorder: 'border-purple-500/50 dark:border-purple-400/55 shadow-[0_0_0_1px_rgba(168,85,247,0.35)]',
    selectedBg: 'bg-purple-500/12 dark:bg-purple-400/18',
    selectedTitle: 'text-purple-950 dark:text-purple-200',
    hoverBorder: 'hover:border-purple-500/40',
    hoverBg: 'hover:bg-purple-500/6 dark:hover:bg-purple-400/10',
    iconColor: 'text-purple-500 dark:text-purple-400',
  },
  rose: {
    label: 'hồng san hô',
    bg: 'bg-rose-500/10 dark:bg-rose-400/15',
    canvasBg: 'bg-[#fff8f9] dark:bg-[#201518]',
    dot: 'bg-rose-500',
    activeRing: 'ring-rose-500 dark:ring-rose-400',
    border: 'border-rose-500/30',
    glow: 'rgba(244,63,94,0.25)',
    accentRgb: '244, 63, 94',
    accentAltRgb: '251, 146, 60',
    selectedBorder: 'border-rose-500/50 dark:border-rose-400/55 shadow-[0_0_0_1px_rgba(244,63,94,0.35)]',
    selectedBg: 'bg-rose-500/12 dark:bg-rose-400/18',
    selectedTitle: 'text-rose-950 dark:text-rose-200',
    hoverBorder: 'hover:border-rose-500/40',
    hoverBg: 'hover:bg-rose-500/6 dark:hover:bg-rose-400/10',
    iconColor: 'text-rose-500 dark:text-rose-400',
  },
};

export function getNoteAccentCssVars(color?: QuickNoteColor): Record<string, string> {
  const safeColor = resolveNoteColor(color, 'amber');
  const palette = COLOR_MAP[safeColor];
  return {
    '--note-accent-rgb': palette.accentRgb,
    '--note-accent-alt-rgb': palette.accentAltRgb,
  };
}

export interface ChecklistRow {
  lineIndex: number;
  taskId: string;
  completed: boolean;
  text: string;
  reminderAt?: string | null;
}

export const toDatetimeLocal = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

export const formatReminderBadge = (isoString?: string | null): string => {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const timeStr = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    if (isToday) return `${timeStr} Hôm nay`;
    return `${timeStr} ${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
  } catch {
    return '';
  }
};

export const playPopSound = () => {
  // Silent no-op: sound effects disabled across app
};

export const cleanChecklistText = (raw?: string | null): string => sanitizeChecklistContent(raw);

export const normalizeChecklistDraft = (raw?: string | null): string => {
  if (!raw || !raw.trim()) return '- [ ] ';

  const cleaned = htmlToPlainText(raw, { blockSeparator: '\n' }).replace(/\r\n/g, '\n');

  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const checkMatch = line.match(/^(?:[-*•]\s*)?\[([ xX])\]\s*(.*)$/);
      const isChecked = checkMatch ? checkMatch[1].toLowerCase() === 'x' : false;
      const body = (checkMatch ? checkMatch[2] : line.replace(/^(?:[-*•]\s*|\d+[.)]\s*|#{1,6}\s+)/, ''))
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/__([^_\n]+)__/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1')
        .trim();
      return body ? `- [${isChecked ? 'x' : ' '}] ${body}` : '';
    })
    .filter(Boolean);

  return lines.length > 0 ? lines.join('\n') : '- [ ] ';
};

import { convertMarkdownToNoteHtml } from './noteMarkdown';

/**
 * Safely converts AI Writing Tools markdown output into clean, semantic HTML.
 * Reuses the O(n) noteMarkdown parser with headingBase=2 to preserve AI Writing Tools styling.
 */
export const formatWritingToolResultHtml = (
  markdown: string,
  options?: { forEditor?: boolean }
): string => {
  if (!markdown || !markdown.trim()) return '';
  return convertMarkdownToNoteHtml(markdown, {
    forEditor: Boolean(options?.forEditor),
    headingBase: 2,
  });
};

export const formatWritingToolPlainText = (markdown: string): string => {
  if (!markdown || !markdown.trim()) return '';
  return markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      const checkMatch = trimmed.match(/^(?:[-*•]\s*)?\[([ xX])\]\s*(.*)$/);
      if (checkMatch) {
        const mark = checkMatch[1].toLowerCase() === 'x' ? '☑' : '☐';
        return `${mark} ${checkMatch[2].replace(/\*\*([^*\n]+?)\*\*/g, '$1').replace(/__([^_\n]+?)__/g, '$1')}`;
      }
      const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (bulletMatch) {
        return `• ${bulletMatch[1].replace(/\*\*([^*\n]+?)\*\*/g, '$1').replace(/__([^_\n]+?)__/g, '$1')}`;
      }
      return trimmed
        .replace(/^#{1,3}\s+/, '')
        .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
        .replace(/__([^_\n]+?)__/g, '$1');
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const convertTextToNoteBlocks = (text: string): HTMLElement[] => {
  if (!text || !text.trim()) return [];
  const sanitizedHtml = formatWritingToolResultHtml(text, { forEditor: true });
  if (!sanitizedHtml) return [];

  const container = document.createElement('div');
  container.innerHTML = sanitizedHtml;
  const blocks: HTMLElement[] = [];

  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      blocks.push(child as HTMLElement);
    } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
      const p = document.createElement('p');
      p.textContent = child.textContent.trim();
      blocks.push(p);
    }
  }
  return blocks;
};

export const getStrictSelectionLineRects = (
  range: Range,
  canvasRect: DOMRect
): Array<{ top: number; left: number; width: number; height: number }> => {
  if (range.collapsed) return [];

  const textNodes: Text[] = [];
  const root = range.commonAncestorContainer;

  if (root.nodeType === Node.TEXT_NODE) {
    if (root.textContent && root.textContent.trim().length > 0) {
      textNodes.push(root as Text);
    }
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        try {
          if (!node.textContent || node.textContent.trim().length === 0) {
            return NodeFilter.FILTER_REJECT;
          }
          return range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        } catch {
          return NodeFilter.FILTER_REJECT;
        }
      },
    });

    const curr = walker.currentNode;
    if (curr && curr.nodeType === Node.TEXT_NODE && curr.textContent && curr.textContent.trim().length > 0) {
      try {
        if (range.intersectsNode(curr)) textNodes.push(curr as Text);
      } catch {}
    }
    while (walker.nextNode()) {
      textNodes.push(walker.currentNode as Text);
    }
  }

  interface RelRect {
    top: number;
    bottom: number;
    left: number;
    right: number;
    height: number;
  }

  const rawRects: RelRect[] = [];

  for (const node of textNodes) {
    const text = node.textContent;
    if (!text || text.trim().length === 0) continue;

    let start = node === range.startContainer ? range.startOffset : 0;
    let end = node === range.endContainer ? range.endOffset : text.length;

    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;

    if (end <= start) continue;

    const nodeRange = document.createRange();
    try {
      nodeRange.setStart(node, start);
      nodeRange.setEnd(node, end);
      const clientRects = nodeRange.getClientRects();
      for (let i = 0; i < clientRects.length; i++) {
        const r = clientRects[i];
        if (r.width > 1 && r.height > 2) {
          const relTop = r.top - canvasRect.top;
          const relLeft = r.left - canvasRect.left;
          rawRects.push({
            top: relTop,
            bottom: relTop + r.height,
            left: relLeft,
            right: relLeft + r.width,
            height: r.height,
          });
        }
      }
    } catch {}
  }

  if (rawRects.length === 0) return [];

  // Sort top-to-bottom, left-to-right for deterministic visual line grouping
  rawRects.sort((a, b) => a.top - b.top || a.left - b.left);

  const isSameVisualLine = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) => {
    const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const minHeight = Math.min(a.bottom - a.top, b.bottom - b.top);
    if (minHeight <= 0) return false;
    return overlap >= 0.5 * minHeight;
  };

  // Group all raw rects by visual line and merge horizontally into ONE continuous rect per line
  const lineGroups: Array<{ top: number; bottom: number; left: number; right: number }> = [];

  for (const r of rawRects) {
    const group = lineGroups.find((g) => isSameVisualLine(g, r));
    if (group) {
      group.left = Math.min(group.left, r.left);
      group.right = Math.max(group.right, r.right);
      group.top = Math.min(group.top, r.top);
      group.bottom = Math.max(group.bottom, r.bottom);
    } else {
      lineGroups.push({
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
      });
    }
  }

  // Secondary consolidation pass in case transitive rects expanded a line's vertical bounds
  lineGroups.sort((a, b) => a.top - b.top || a.left - b.left);
  const consolidated: Array<{ top: number; bottom: number; left: number; right: number }> = [];
  for (const g of lineGroups) {
    const prev = consolidated[consolidated.length - 1];
    if (prev && isSameVisualLine(prev, g)) {
      prev.left = Math.min(prev.left, g.left);
      prev.right = Math.max(prev.right, g.right);
      prev.top = Math.min(prev.top, g.top);
      prev.bottom = Math.max(prev.bottom, g.bottom);
    } else {
      consolidated.push({ ...g });
    }
  }

  // Filter out spurious micro-artifacts and apply slight horizontal padding (2px) so tail chars never clip
  const HORIZONTAL_PAD = 2;
  const VERTICAL_PAD = 1;

  const padded = consolidated
    .filter((m) => {
      const w = m.right - m.left;
      const h = m.bottom - m.top;
      return w >= 4 && h >= 8 && h <= 84;
    })
    .map((m) => ({
      left: Math.max(0, m.left - HORIZONTAL_PAD),
      right: m.right + HORIZONTAL_PAD,
      top: m.top - VERTICAL_PAD,
      bottom: m.bottom + VERTICAL_PAD,
    }))
    .sort((a, b) => a.top - b.top || a.left - b.left);

  // Prevent adjacent line pills from overlapping vertically (eliminates darker overlap seams)
  for (let i = 1; i < padded.length; i++) {
    const prev = padded[i - 1];
    const curr = padded[i];
    if (prev.bottom > curr.top) {
      const mid = (prev.bottom + curr.top) / 2;
      prev.bottom = mid;
      curr.top = mid;
    }
  }

  return padded.map((m) => ({
    top: m.top,
    left: m.left,
    width: Math.max(8, m.right - m.left),
    height: Math.max(14, m.bottom - m.top),
  }));
};

const escapeHtmlAttr = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const BLOCKED_MEDIA_DATA_MIME_RE =
  /^data:(?:text\/html|image\/svg\+xml|application\/xhtml\+xml|text\/javascript|application\/(?:x-)?javascript|text\/xml|application\/xml)\b/i;

const SAFE_MEDIA_DATA_RE =
  /^data:(?:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif)|application\/pdf|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|text\/(?:plain|csv|markdown)|application\/(?:json|zip|x-zip-compressed|octet-stream|msword|vnd\.[a-z0-9.+-]+))(?:;[a-z0-9=._+-]+)*;base64,/i;

export const sanitizeMediaUrl = (url: string): string => {
  const trimmed = (url || '').trim();
  if (!trimmed || trimmed === '#') return '#';
  if (/^(?:https?:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  if (BLOCKED_MEDIA_DATA_MIME_RE.test(trimmed)) {
    return '#';
  }
  if (SAFE_MEDIA_DATA_RE.test(trimmed)) {
    return trimmed;
  }
  return '#';
};

const FILE_GLYPH_SVG: Record<string, string> = {
  // Spreadsheet grid with header bar & cells
  excel: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="15" height="14" rx="2.4"/><line x1="2.5" y1="7.5" x2="17.5" y2="7.5"/><line x1="8" y1="7.5" x2="8" y2="17"/><line x1="2.5" y1="12.25" x2="17.5" y2="12.25"/></svg>',
  // Document ribbon loop + lines
  pdf: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.2c-1.4 0-2 1.3-1.4 2.7.7 1.7 2.5 4.2 4.3 5.5 1.3.9 2.6.8 2.9-.1.3-.9-.6-1.8-2.3-1.7-2.2.1-5.2 1.2-7.3 2.5-1.5.9-2.2 2-1.7 2.7.5.8 1.9.4 3.2-1.3 1.5-2 2.9-5.5 3.3-8.1.2-1.3-.3-2.2-1-2.2z"/></svg>',
  // Editorial word-processing lines with bold heading bar
  word: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.5" width="6" height="4.5" rx="1"/><line x1="11.5" y1="4.7" x2="17" y2="4.7"/><line x1="11.5" y1="7.7" x2="17" y2="7.7"/><line x1="3" y1="11.2" x2="17" y2="11.2"/><line x1="3" y1="14.5" x2="13.5" y2="14.5"/></svg>',
  // Presentation slide chart
  ppt: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.2" width="15" height="10.8" rx="2"/><path d="M10 8.6V5.5a3.1 3.1 0 1 1-3.1 3.1H10z"/><line x1="10" y1="14" x2="10" y2="17.2"/><line x1="6.8" y1="17.2" x2="13.2" y2="17.2"/></svg>',
  // Executable / App microchip + terminal core
  exec: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="5.2" y="5.2" width="9.6" height="9.6" rx="2.2"/><polyline points="7.8 8.3 9.7 10 7.8 11.7"/><line x1="10.8" y1="11.7" x2="12.5" y2="11.7"/><line x1="8" y1="2.6" x2="8" y2="5.2"/><line x1="12" y1="2.6" x2="12" y2="5.2"/><line x1="8" y1="14.8" x2="8" y2="17.4"/><line x1="12" y1="14.8" x2="12" y2="17.4"/><line x1="2.6" y1="8" x2="5.2" y2="8"/><line x1="2.6" y1="12" x2="5.2" y2="12"/><line x1="14.8" y1="8" x2="17.4" y2="8"/><line x1="14.8" y1="12" x2="17.4" y2="12"/></svg>',
  // Archive zipper track & puller
  archive: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="7.5" y="10.2" width="5" height="6.2" rx="1.5"/><circle cx="10" cy="13.7" r="0.9"/><line x1="8.5" y1="3.2" x2="10.2" y2="3.2"/><line x1="9.8" y1="5.6" x2="11.5" y2="5.6"/><line x1="8.5" y1="8" x2="10.2" y2="8"/></svg>',
  // Encrypted Buyo backup vault shield
  backup: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.6l6 2.3v4.5c0 3.7-2.5 6.8-6 8-3.5-1.2-6-4.3-6-8V4.9l6-2.3z"/><polyline points="7.5 10 9.3 11.8 12.8 8.3"/></svg>',
  // Image landscape frame
  image: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4"/><circle cx="7.2" cy="7.8" r="1.3"/><path d="M3.2 14.4l4.1-4.1 2.9 2.8 2.4-2.2 4.2 3.5"/></svg>',
  // Video film frame + play triangle
  video: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="15" height="12" rx="2.4"/><path d="M8.5 7.4l4.4 2.6-4.4 2.6V7.4z"/></svg>',
  // Audio waveform bars
  audio: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><line x1="4" y1="8.5" x2="4" y2="11.5"/><line x1="7" y1="6" x2="7" y2="14"/><line x1="10" y1="3.8" x2="10" y2="16.2"/><line x1="13" y1="6.5" x2="13" y2="13.5"/><line x1="16" y1="8.5" x2="16" y2="11.5"/></svg>',
  // Source code brackets
  code: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polyline points="6.6 6.5 3 10 6.6 13.5"/><polyline points="13.4 6.5 17 10 13.4 13.5"/><line x1="11.3" y1="4.8" x2="8.7" y2="15.2"/></svg>',
  // Ruled text document
  text: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="3.5" y1="5.2" x2="13" y2="5.2"/><line x1="3.5" y1="8.6" x2="16.5" y2="8.6"/><line x1="3.5" y1="12" x2="16.5" y2="12"/><line x1="3.5" y1="15.4" x2="11" y2="15.4"/></svg>',
  // Generic file
  default: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 3.2h6.3l3.3 3.3v10.3H5.2V3.2z"/><polyline points="11.2 3.2 11.2 6.8 14.8 6.8"/></svg>',
};

export type AppleDocVariant =
  | 'pdf'
  | 'word'
  | 'excel'
  | 'ppt'
  | 'exec'
  | 'archive'
  | 'backup'
  | 'image'
  | 'video'
  | 'audio'
  | 'code'
  | 'text'
  | 'default';

export const getAppleDocMeta = (ext: string): { variant: AppleDocVariant; badge: string } => {
  const e = (ext || '').toLowerCase().trim();
  let variant: AppleDocVariant = 'default';
  let badge = (e.replace(/[^a-z0-9]/gi, '').slice(0, 4) || 'FILE').toUpperCase();

  if (e === 'pdf') {
    variant = 'pdf';
    badge = 'PDF';
  } else if (['doc', 'docx', 'rtf', 'odt'].includes(e)) {
    variant = 'word';
    badge = e === 'doc' ? 'DOC' : 'DOCX';
  } else if (['xls', 'xlsx', 'xlsm', 'csv', 'ods'].includes(e)) {
    variant = 'excel';
    badge = e === 'csv' ? 'CSV' : e === 'xls' ? 'XLS' : 'XLSX';
  } else if (['ppt', 'pptx', 'key'].includes(e)) {
    variant = 'ppt';
    badge = e === 'ppt' ? 'PPT' : 'PPTX';
  } else if (['exe', 'msi', 'dmg', 'pkg', 'app', 'apk', 'bat', 'cmd', 'sh'].includes(e)) {
    variant = 'exec';
    badge = e.toUpperCase().slice(0, 4);
  } else if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2'].includes(e)) {
    variant = 'archive';
    badge = e.toUpperCase().slice(0, 3);
  } else if (['buyobackup', 'backup', 'bak'].includes(e)) {
    variant = 'backup';
    badge = 'BUYO';
  } else if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'svg', 'bmp', 'avif'].includes(e)) {
    variant = 'image';
    badge = e === 'jpeg' ? 'JPG' : e.toUpperCase().slice(0, 4);
  } else if (['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(e)) {
    variant = 'video';
    badge = e.toUpperCase().slice(0, 4);
  } else if (['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac'].includes(e)) {
    variant = 'audio';
    badge = e.toUpperCase().slice(0, 4);
  } else if (['json', 'xml', 'js', 'ts', 'tsx', 'jsx', 'html', 'css', 'sql', 'py', 'yml', 'yaml'].includes(e)) {
    variant = 'code';
    badge = e.toUpperCase().slice(0, 4);
  } else if (['txt', 'md', 'log', 'ini', 'env'].includes(e)) {
    variant = 'text';
    badge = e.toUpperCase().slice(0, 4) || 'TXT';
  }

  return { variant, badge };
};

export const getAppleDocSvg = (ext: string): string => {
  const { variant, badge } = getAppleDocMeta(ext);
  const glyph = FILE_GLYPH_SVG[variant] || FILE_GLYPH_SVG.default;
  const compactClass = badge.length >= 4 ? ' is-compact' : '';
  // Layered Apple folded-sheet icon + DOMPurify-safe inline SVG glyph (no <defs>/<text>)
  return `<span class="apple-file-icon apple-file-icon-${variant}${compactClass}" data-icon-v="2" aria-hidden="true"><span class="apple-file-icon-fold"></span><span class="apple-file-icon-glyph">${glyph}</span><span class="apple-file-icon-ribbon">${badge}</span></span>`;
};

export const generateInlineImageHtml = (dataUrl: string, name: string): string => {
  const safeSrc = escapeHtmlAttr(sanitizeMediaUrl(dataUrl));
  const safeAlt = escapeHtmlAttr(name || 'Hình ảnh');
  return `<p><span class="apple-img-wrapper" contenteditable="false" data-media-type="image" style="position: relative; display: inline-flex; line-height: 0; font-size: 0; padding: 0; margin: 4px 0; max-width: 100%; vertical-align: middle; border-radius: 14px; overflow: hidden; box-shadow: 0 3px 12px rgba(0,0,0,0.08); border: 1px solid rgba(0,0,0,0.08); background: transparent;">
    <img src="${safeSrc}" alt="${safeAlt}" class="apple-note-inline-img" style="max-width: 320px; max-height: 220px; width: auto; height: auto; object-fit: contain; border-radius: 13px; display: block; margin: 0; padding: 0; border: none; box-shadow: none; vertical-align: top; line-height: 0; cursor: zoom-in;" title="Nhấp để xem ảnh đầy đủ" />
    <button type="button" class="apple-img-delete-btn" title="Xóa hình ảnh này" aria-label="Xóa hình ảnh này"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.25h11M5.5 4.25V2.9a1.15 1.15 0 0 1 1.15-1.15h2.7a1.15 1.15 0 0 1 1.15 1.15v1.35m1.75 0v8.6a1.4 1.4 0 0 1-1.4 1.4H5.15a1.4 1.4 0 0 1-1.4-1.4v-8.6"/><line x1="6.5" y1="7" x2="6.5" y2="11.75"/><line x1="9.5" y1="7" x2="9.5" y2="11.75"/></svg></button>
  </span></p>`;
};

export const generateFileCardHtml = (fileIdOrUrl: string, fileName: string, ext: string, sizeStr: string): string => {
  const docSvg = getAppleDocSvg(ext);
  const isAttachmentId = fileIdOrUrl.startsWith('att_');
  const safeIdOrUrl = escapeHtmlAttr(isAttachmentId ? fileIdOrUrl : sanitizeMediaUrl(fileIdOrUrl));
  const safeName = escapeHtmlAttr(fileName || 'Tệp đính kèm');
  const safeExt = escapeHtmlAttr((ext || '').replace(/[^a-z0-9._-]/gi, ''));
  const extUpper = safeExt ? safeExt.toUpperCase() : 'FILE';
  const safeSize = escapeHtmlAttr(sizeStr || '');
  const metaText = safeSize ? `${extUpper} • ${safeSize}` : extUpper;
  const fileIdAttr = isAttachmentId ? `data-file-id="${safeIdOrUrl}"` : '';
  const fileUrlAttr = !isAttachmentId ? `data-file-url="${safeIdOrUrl}"` : '';
  const downloadHref = isAttachmentId ? '#' : safeIdOrUrl;

  return `<p><span class="apple-file-attachment" contenteditable="false" data-media-type="file" ${fileIdAttr} ${fileUrlAttr} data-file-name="${safeName}" data-file-ext="${safeExt}" data-file-size="${safeSize}">
    ${docSvg}
    <span class="apple-file-attachment-meta">
      <span class="apple-file-attachment-title" title="${safeName}">${safeName}</span>
      <span class="apple-file-attachment-size">${metaText}</span>
    </span>
    <span class="apple-file-attachment-actions">
      <button type="button" class="apple-file-preview-btn" title="Xem trước tệp (Quick Look)" aria-label="Xem trước ${safeName}"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M1.2 8s2.7-4.8 6.8-4.8S14.8 8 14.8 8s-2.7 4.8-6.8 4.8S1.2 8 1.2 8z"/><circle cx="8" cy="8" r="2.2"/></svg></button>
      <a href="${downloadHref}" download="${safeName}" class="apple-file-download-btn" title="Tải xuống tệp ${safeName}" aria-label="Tải xuống ${safeName}"><svg width="12.5" height="12.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M2.5 13h11"/></svg></a>
      <button type="button" class="apple-file-delete-btn" title="Xóa tệp đính kèm" aria-label="Xóa ${safeName}"><svg width="12.5" height="12.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.2h11M5.5 4.2V2.9a1.1 1.1 0 0 1 1.1-1.1h2.8a1.1 1.1 0 0 1 1.1 1.1v1.3m1.6 0v8.7a1.3 1.3 0 0 1-1.3 1.3H5.2a1.3 1.3 0 0 1-1.3-1.3V4.2"/><line x1="6.6" y1="7.1" x2="6.6" y2="11.6"/><line x1="9.4" y1="7.1" x2="9.4" y2="11.6"/></svg></button>
    </span>
  </span></p>`;
};

const ENSURE_HTML_CACHE_LIMIT = 24;
const ensureHtmlCache = new Map<string, string>();
const IMG_DELETE_BTN_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.25h11M5.5 4.25V2.9a1.15 1.15 0 0 1 1.15-1.15h2.7a1.15 1.15 0 0 1 1.15 1.15v1.35m1.75 0v8.6a1.4 1.4 0 0 1-1.4 1.4H5.15a1.4 1.4 0 0 1-1.4-1.4v-8.6"/><line x1="6.5" y1="7" x2="6.5" y2="11.75"/><line x1="9.5" y1="7" x2="9.5" y2="11.75"/></svg>`;

const getImagesCacheSig = (noteImages?: NoteImageAttachment[]): string => {
  if (!noteImages || noteImages.length === 0) return '';
  return noteImages.map((img) => `${img.id || ''}:${img.url?.length || 0}`).join('|');
};

export const ensureHtml = (content: string, noteImages?: NoteImageAttachment[]): string => {
  if (!content) return '<p><br></p>';

  // Fast O(1) cache hit: avoids re-running DOMPurify + DOMParser on multi-MB Base64 notes
  const cacheKey = `${content.length}:${content.slice(0, 64)}:${content.slice(-64)}|${getImagesCacheSig(noteImages)}`;
  const cached = ensureHtmlCache.get(cacheKey);
  if (cached !== undefined && cached !== '') {
    ensureHtmlCache.delete(cacheKey);
    ensureHtmlCache.set(cacheKey, cached);
    return cached;
  }

  let cleaned = sanitizeNoteHTML(content);

  cleaned = cleaned
    .replace(/&lt;p&gt;/gi, '')
    .replace(/&lt;\/p&gt;/gi, '')
    .replace(/<p>\s*<p>/gi, '<p>')
    .replace(/<\/p>\s*<\/p>/gi, '</p>');

  cleaned = cleaned.replace(/<h([1-3])([^>]*)>([\s\S]*?)<\/h\1>/gi, (_, lvl, attrs, inner) => {
    return `<h${lvl}${attrs}>${inner.replace(/<\/?(?:b|strong)>/gi, '')}</h${lvl}>`;
  });

  if (cleaned.includes('apple-img-action-bar')) {
    cleaned = cleaned.replace(/<span class=["']apple-img-action-bar["'][^>]*>[\s\S]*?<\/span>/gi, '');
  }

  const isHtmlContent = /<(p|div|h[1-6]|ul|ol|li|b|strong|i|em|u|s|strike|br|span|img|a|font)\b[^>]*>/i.test(cleaned);

  let result: string;
  if (isHtmlContent) {
    const normalizedHtml = cleaned.replace(/^#\s+(.*?)$/gm, '<h2>$1</h2>');
    if (typeof document !== 'undefined') {
      try {
        // Single DOMParser pass for images, file cards, and smart entity linkification
        const parser = new DOMParser();
        const doc = parser.parseFromString(normalizedHtml, 'text/html');
        let modified = false;

        const imgs = doc.querySelectorAll('img');
        imgs.forEach((img, idx) => {
          let src = img.getAttribute('src') || '';
          if ((src.startsWith('blob:') || !src) && noteImages && noteImages.length > 0) {
            const matchImg = noteImages[idx] || noteImages.find((item) => item.url?.startsWith('data:image/'));
            if (matchImg?.url && matchImg.url.startsWith('data:image/')) {
              src = matchImg.url;
              img.setAttribute('src', src);
              modified = true;
            } else if (src.startsWith('blob:')) {
              img.setAttribute('src', '');
              modified = true;
            }
          } else if (src.startsWith('blob:')) {
            img.setAttribute('src', '');
            modified = true;
          }

          // Decode inline images off the critical frame when switching from To-do to Notes
          if (img.getAttribute('decoding') !== 'async') {
            img.setAttribute('decoding', 'async');
            modified = true;
          }
          if (img.getAttribute('loading') !== 'lazy') {
            img.setAttribute('loading', 'lazy');
            modified = true;
          }

          const wrapper = img.closest('.apple-img-wrapper');
          if (!wrapper) {
            modified = true;
            const safeSrc = escapeHtmlAttr(sanitizeMediaUrl(src));
            const safeAlt = escapeHtmlAttr(img.getAttribute('alt') || 'Hình ảnh');
            const span = document.createElement('span');
            span.className = 'apple-img-wrapper';
            span.setAttribute('contenteditable', 'false');
            span.setAttribute('data-media-type', 'image');
            span.setAttribute('style', 'position: relative; display: inline-flex; line-height: 0; font-size: 0; padding: 0; margin: 6px 0; max-width: 100%; vertical-align: middle; border-radius: 14px; overflow: hidden; box-shadow: 0 3px 12px rgba(0,0,0,0.08); border: 1px solid rgba(0,0,0,0.08); background: transparent;');
            span.innerHTML = `<img src="${safeSrc}" alt="${safeAlt}" decoding="async" loading="lazy" class="apple-note-inline-img" style="max-width: 320px; max-height: 220px; width: auto; height: auto; object-fit: contain; border-radius: 13px; display: block; margin: 0; padding: 0; border: none; box-shadow: none; vertical-align: top; line-height: 0; cursor: zoom-in;" title="Nhấp để xem ảnh đầy đủ" /><button type="button" class="apple-img-delete-btn" title="Xóa hình ảnh này" aria-label="Xóa hình ảnh này">${IMG_DELETE_BTN_SVG}</button>`;
            img.replaceWith(span);
          } else {
            if (img.getAttribute('src') !== src) {
              img.setAttribute('src', src);
              modified = true;
            }
            const existingBtn = wrapper.querySelector('.apple-img-delete-btn');
            if (!existingBtn) {
              modified = true;
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'apple-img-delete-btn';
              btn.setAttribute('title', 'Xóa hình ảnh này');
              btn.setAttribute('aria-label', 'Xóa hình ảnh này');
              btn.innerHTML = IMG_DELETE_BTN_SVG;
              wrapper.appendChild(btn);
            } else if (
              existingBtn.hasAttribute('style') ||
              existingBtn.getAttribute('title') !== 'Xóa hình ảnh này' ||
              existingBtn.innerHTML !== IMG_DELETE_BTN_SVG
            ) {
              modified = true;
              existingBtn.removeAttribute('style');
              existingBtn.setAttribute('title', 'Xóa hình ảnh này');
              existingBtn.setAttribute('aria-label', 'Xóa hình ảnh này');
              existingBtn.innerHTML = IMG_DELETE_BTN_SVG;
            }
          }
        });

        const fileCards = doc.querySelectorAll('.apple-file-attachment');
        fileCards.forEach((card) => {
          const hasIcon = !!card.querySelector('.apple-file-icon[data-icon-v="2"]');
          const hasActions = !!card.querySelector('.apple-file-preview-btn, .apple-file-download-btn, .apple-file-delete-btn');
          const hasLegacyCard =
            !hasIcon ||
            !card.querySelector('.apple-file-attachment-meta') ||
            Boolean(card.getAttribute('style')) ||
            card.outerHTML.includes('buyo-doc-') ||
            card.outerHTML.includes('rgba(0,113,227') ||
            card.outerHTML.includes('rgba(52,199,89') ||
            card.outerHTML.includes('rgba(255,59,48');
          if (!hasIcon || !hasActions || hasLegacyCard) {
            modified = true;
            const fileId = card.getAttribute('data-file-id') || '';
            const fileUrl = card.getAttribute('data-file-url') || '';
            const fileName = card.getAttribute('data-file-name') || card.querySelector('.apple-file-attachment-title')?.textContent?.trim() || 'Tệp đính kèm';
            let ext = card.getAttribute('data-file-ext') || '';
            if (!ext && fileName.includes('.')) ext = fileName.split('.').pop() || '';
            const sizeStr = card.getAttribute('data-file-size') || card.querySelector('.apple-file-attachment-size')?.textContent?.trim() || '';

            const freshHtml = generateFileCardHtml(fileId || fileUrl || '#', fileName, ext, sizeStr);
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = freshHtml;
            const freshCard = tempDiv.querySelector('.apple-file-attachment');
            if (freshCard) card.replaceWith(freshCard);
          }
        });

        const linkified = linkifyContainerDom(doc.body);
        result = modified || linkified ? sanitizeNoteHTML(doc.body.innerHTML) : normalizedHtml;
      } catch {
        result = normalizedHtml;
      }
    } else {
      result = sanitizeNoteHTML(linkifyNoteHtml(normalizedHtml));
    }
  } else {
    const rendered = cleaned
      .split('\n')
      .map((line) => {
        const l = line.trim();
        if (!l) return '<p><br></p>';
        if (l.startsWith('# ')) return `<h2>${l.substring(2)}</h2>`;
        if (/^(?:-\s*)?\[([ xX])\]/.test(l)) return `<p>${l}</p>`;
        if (l.startsWith('- ')) return `<ul><li>${l.substring(2)}</li></ul>`;
        const numMatch = l.match(/^(\d+)\.\s+(.*)$/);
        if (numMatch) return `<ol><li>${numMatch[2]}</li></ol>`;
        return `<p>${l}</p>`;
      })
      .join('');
    result = sanitizeNoteHTML(linkifyNoteHtml(rendered));
  }

  if (ensureHtmlCache.size >= ENSURE_HTML_CACHE_LIMIT) {
    const oldestKey = ensureHtmlCache.keys().next().value;
    if (oldestKey !== undefined) ensureHtmlCache.delete(oldestKey);
  }
  ensureHtmlCache.set(cacheKey, result);
  return result;
};

export const extractPlainText = (html: string): string => {
  if (!html) return '';
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;

  // Use inert DOMParser document (scripts, images, and inline event handlers never execute)
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      doc.querySelectorAll('svg, script, style').forEach((el) => el.remove());
      doc.querySelectorAll('.apple-file-attachment').forEach((card) => {
        const name =
          card.getAttribute('data-file-name') ||
          card.querySelector('.apple-file-attachment-title')?.textContent?.trim() ||
          'Tệp đính kèm';
        card.replaceWith(doc.createTextNode(` 📎 ${name} `));
      });
      doc.querySelectorAll('br').forEach((br) => {
        br.replaceWith(doc.createTextNode('\n'));
      });
      doc.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6').forEach((block) => {
        const sep = /^H[1-6]$/.test(block.tagName) ? '\n\n' : '\n';
        block.appendChild(doc.createTextNode(sep));
      });
      const raw = doc.body.textContent || '';
      return raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    } catch {
      // Fall through to pure text parser below
    }
  }

  return htmlToPlainText(html, { blockSeparator: '\n' })
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const formatNotePreview = (content: string): string => {
  if (!content || !content.trim()) return 'Trống...';
  try {
    if (typeof document !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(content, 'text/html');
      doc.querySelectorAll('svg, script, style').forEach((el) => el.remove());
      doc.querySelectorAll('.apple-file-attachment').forEach((card) => {
        const name = card.getAttribute('data-file-name') || card.querySelector('.apple-file-attachment-title')?.textContent?.trim() || 'Tệp đính kèm';
        card.replaceWith(document.createTextNode(` 📎 ${name} `));
      });
      doc.querySelectorAll('.apple-img-wrapper').forEach((wrapper) => {
        const alt = wrapper.querySelector('img')?.getAttribute('alt') || 'Hình ảnh';
        wrapper.replaceWith(document.createTextNode(` 🖼️ ${alt} `));
      });
      const raw = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
      if (!raw) return 'Trống...';
      return raw.replace(/^(?:-\s*)?\[([ xX])\]\s*/, (_, check) =>
        check.toLowerCase() === 'x' ? '☑ ' : '☐ '
      );
    }
  } catch {}

  let plain = content.replace(
    /<span\b[^>]*class=["'][^"']*apple-file-attachment[^"']*["'][^>]*data-file-name=["']([^"']+)["'][^>]*>[\s\S]*?<\/span>/gi,
    ' 📎 $1 '
  );
  plain = plain.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '');
  plain = plain.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return plain || 'Trống...';
};

export const removeAttachmentFromHtml = (rawHtml: string, targetUrl: string, targetName?: string): string => {
  if (!rawHtml || (!targetUrl && !targetName)) return rawHtml;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    let modified = false;

    const fileBadges = Array.from(doc.querySelectorAll('.apple-file-attachment'));
    fileBadges.forEach((badge) => {
      const fileId = badge.getAttribute('data-file-id');
      const u = badge.getAttribute('data-file-url');
      const n = badge.getAttribute('data-file-name');
      const a = badge.querySelector('a');
      const href = a?.getAttribute('href');
      const download = a?.getAttribute('download');

      if (
        (targetUrl && (fileId === targetUrl || u === targetUrl || href === targetUrl)) ||
        (targetName && (n === targetName || download === targetName))
      ) {
        if (fileId) {
          attachmentService.deleteAttachment(fileId).catch(console.error);
        }
        const parent = badge.parentElement;
        badge.remove();
        modified = true;
        if (parent && parent.tagName.toLowerCase() === 'p' && parent.children.length === 0 && !parent.textContent?.trim()) {
          parent.remove();
        }
      }
    });

    const imgWrappers = Array.from(doc.querySelectorAll('.apple-img-wrapper, img'));
    imgWrappers.forEach((el) => {
      const img = el.tagName.toLowerCase() === 'img' ? (el as HTMLImageElement) : el.querySelector('img');
      const src = img?.getAttribute('src') || '';
      const alt = img?.getAttribute('alt') || '';

      if ((targetUrl && src === targetUrl) || (targetName && alt === targetName)) {
        const targetContainer = el.closest('.apple-img-wrapper') || el;
        const parent = targetContainer.parentElement;
        targetContainer.remove();
        modified = true;
        if (parent && parent.tagName.toLowerCase() === 'p' && parent.children.length === 0 && !parent.textContent?.trim()) {
          parent.remove();
        }
      }
    });

    if (modified) return doc.body.innerHTML;
  } catch (err) {
    console.error('Lỗi khi xóa tệp khỏi HTML:', err);
  }
  return rawHtml;
};
