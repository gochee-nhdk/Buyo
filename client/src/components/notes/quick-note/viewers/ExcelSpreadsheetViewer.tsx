import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SFArrowClockwise } from '@/components/ui/AppleIcon';

const Search = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
  </svg>
);
const ChevronUp = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m18 15-6-6-6 6" />
  </svg>
);
const ChevronDown = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);
const ZoomIn = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="11" x2="11" y1="8" y2="14" /><line x1="8" x2="14" y1="11" y2="11" />
  </svg>
);
const ZoomOut = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="8" x2="14" y1="11" y2="11" />
  </svg>
);
const Table2 = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h18" /><path d="M3 15h18" /><path d="M9 3v18" />
  </svg>
);
const X = ({ className = 'w-3 h-3' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" /><path d="m6 6 12 12" />
  </svg>
);
import { columnIndexToLabel, computeExcelScrollLeft } from '../../../../services/officePreview/excelParser';
import type {
  ExcelCellData,
  ExcelWorkbookPreview,
} from '../../../../services/officePreview/types';
import { PreviewDiagnosticsStrip, PreviewFidelityBadge } from './PreviewStatusBanner';

interface ExcelSpreadsheetViewerProps {
  preview: ExcelWorkbookPreview;
  isSwitchingSheet?: boolean;
  onSelectSheet: (sheetIndex: number) => void;
}

const ROW_HEIGHT_DEFAULT = 28;
const OVERSCAN_ROWS = 8;
const ZOOM_LEVELS = [0.75, 0.85, 1, 1.15, 1.3];

/** Returns relative luminance (0..1) for a 6-digit hex color, or null if unparseable. */
function getHexLuminance(hex: string | undefined): number | null {
  if (!hex || typeof hex !== 'string') return null;
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length !== 6) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** Ensures cell text is always legible against explicit dark/light Excel cell fills. */
function resolveReadableCellTextColor(bgColor: string | undefined, textColor: string | undefined): string {
  const baseColor = textColor || '#111827';
  const bgLum = getHexLuminance(bgColor);
  if (bgLum === null) return baseColor;
  const textLum = getHexLuminance(baseColor);
  if (textLum === null) return baseColor;
  if (bgLum < 0.28 && textLum < 0.45) return '#F8FAFC';
  if (bgLum > 0.82 && textLum > 0.85) return '#111827';
  return baseColor;
}

export const ExcelSpreadsheetViewer: React.FC<ExcelSpreadsheetViewerProps> = React.memo(
  ({ preview, isSwitchingSheet, onSelectSheet }) => {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(560);
    const [zoom, setZoom] = useState(1);
    const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [matchIndex, setMatchIndex] = useState(0);

    const activeSheet = preview.loadedSheets[preview.activeSheetIndex];

    const hiddenRowSet = useMemo(
      () => new Set(activeSheet?.hiddenRows || []),
      [activeSheet?.hiddenRows]
    );
    const hiddenColSet = useMemo(
      () => new Set(activeSheet?.hiddenCols || []),
      [activeSheet?.hiddenCols]
    );

    // Restrict grid & search strictly to usedRange (last row containing actual data/formula)
    const visibleRowIndices = useMemo(() => {
      if (!activeSheet) return [];
      let lastUsedRow = -1;
      for (let r = activeSheet.rows.length - 1; r >= 0; r--) {
        const row = activeSheet.rows[r];
        if (!row) continue;
        const hasData = row.some(
          (cell) => cell && !cell.hidden && Boolean((cell.v && cell.v.trim()) || cell.f)
        );
        if (hasData) {
          lastUsedRow = r;
          break;
        }
      }
      const limitRow = lastUsedRow >= 0 ? lastUsedRow : Math.min(activeSheet.rows.length - 1, 0);
      const out: number[] = [];
      for (let r = 0; r <= limitRow; r++) {
        if (!hiddenRowSet.has(r)) out.push(r);
      }
      return out;
    }, [activeSheet, hiddenRowSet]);

    const visibleColIndices = useMemo(() => {
      if (!activeSheet) return [];
      const out: number[] = [];
      for (let c = 0; c < activeSheet.renderedCols; c++) {
        if (!hiddenColSet.has(c)) out.push(c);
      }
      return out;
    }, [activeSheet, hiddenColSet]);

    // In-sheet search matches
    const searchMatches = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      if (!q || !activeSheet) return [];
      const matches: Array<{ visRowIdx: number; r: number; c: number }> = [];
      for (let vi = 0; vi < visibleRowIndices.length; vi++) {
        const r = visibleRowIndices[vi];
        const row = activeSheet.rows[r];
        if (!row) continue;
        for (let ci = 0; ci < visibleColIndices.length; ci++) {
          const c = visibleColIndices[ci];
          const cell = row[c];
          if (!cell || cell.hidden) continue;
          if (cell.v && cell.v.toLowerCase().includes(q)) {
            matches.push({ visRowIdx: vi, r, c });
            if (matches.length >= 500) return matches;
          }
        }
      }
      return matches;
    }, [searchQuery, activeSheet, visibleRowIndices, visibleColIndices]);

    const activeMatch = searchMatches.length > 0 ? searchMatches[matchIndex % searchMatches.length] : null;
    const jumpRafRef = useRef<number | null>(null);
    const prevSheetIndexRef = useRef<number>(preview.activeSheetIndex);

    const jumpToMatch = useCallback(
      (nextIdx: number) => {
        if (searchMatches.length === 0) return;
        const wrapped = (nextIdx + searchMatches.length) % searchMatches.length;
        setMatchIndex(wrapped);
        const target = searchMatches[wrapped];
        setSelectedCell({ r: target.r, c: target.c });
        const container = scrollRef.current;
        if (!container) return;

        const targetTop = Math.max(
          0,
          target.visRowIdx * ROW_HEIGHT_DEFAULT * zoom - Math.max(120, viewportHeight * 0.35)
        );
        const targetLeft = computeExcelScrollLeft(
          visibleColIndices,
          activeSheet?.colWidths || [],
          target.c,
          zoom,
          container.clientWidth
        );
        container.scrollTop = targetTop;
        container.scrollLeft = targetLeft;
        setScrollTop(targetTop);

        if (jumpRafRef.current !== null) {
          cancelAnimationFrame(jumpRafRef.current);
        }
        const selector = `[data-excel-cell="${target.r}-${target.c}"]`;
        const centerActualCell = (remainingAttempts: number) => {
          jumpRafRef.current = requestAnimationFrame(() => {
            jumpRafRef.current = null;
            const host = scrollRef.current;
            if (!host) return;
            const cellEl = host.querySelector<HTMLElement>(selector);
            if (cellEl) {
              cellEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
              setScrollTop(host.scrollTop);
            } else if (remainingAttempts > 0) {
              centerActualCell(remainingAttempts - 1);
            }
          });
        };
        centerActualCell(1);
      },
      [searchMatches, zoom, viewportHeight, visibleColIndices, activeSheet?.colWidths]
    );

    const jumpToMatchRef = useRef(jumpToMatch);
    jumpToMatchRef.current = jumpToMatch;

    // Auto-scroll and sync selectedCell to match #1 after a light debounce when typing
    useEffect(() => {
      if (!searchQuery.trim() || searchMatches.length === 0) return;
      const timer = window.setTimeout(() => {
        jumpToMatchRef.current(0);
      }, 120);
      return () => window.clearTimeout(timer);
    }, [searchQuery, preview.activeSheetIndex, searchMatches.length]);

    // Reset selection, search, and scroll origin when switching sheets
    useEffect(() => {
      if (prevSheetIndexRef.current === preview.activeSheetIndex) return;
      prevSheetIndexRef.current = preview.activeSheetIndex;
      setSelectedCell(null);
      setSearchQuery('');
      setMatchIndex(0);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
        scrollRef.current.scrollLeft = 0;
      }
      setScrollTop(0);
    }, [preview.activeSheetIndex]);

    // Keep virtualized viewport height synced on mount and after fullscreen/window resize (debounced 240ms to avoid mid-FLIP re-render)
    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      let resizeTimer: ReturnType<typeof setTimeout> | null = null;
      const syncHeight = () => {
        const nextH = el.clientHeight;
        if (nextH > 0) {
          setViewportHeight((prev) => (Math.abs(prev - nextH) > 20 ? nextH : prev));
        }
      };
      syncHeight();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => {
        if (resizeTimer !== null) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          syncHeight();
        }, 240);
      });
      ro.observe(el);
      return () => {
        if (resizeTimer !== null) clearTimeout(resizeTimer);
        ro.disconnect();
      };
    }, []);

    // Cancel any pending rAF on unmount
    useEffect(() => {
      return () => {
        if (jumpRafRef.current !== null) {
          cancelAnimationFrame(jumpRafRef.current);
        }
      };
    }, []);

    const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      setScrollTop(el.scrollTop);
      if (el.clientHeight > 0 && Math.abs(el.clientHeight - viewportHeight) > 20) {
        setViewportHeight(el.clientHeight);
      }
    }, [viewportHeight]);

    // Virtualization window calculation
    const scaledRowHeight = ROW_HEIGHT_DEFAULT * zoom;
    const totalVisibleRows = visibleRowIndices.length;
    const startVisIdx = Math.max(0, Math.floor(scrollTop / scaledRowHeight) - OVERSCAN_ROWS);
    const visibleCount = Math.ceil(viewportHeight / scaledRowHeight) + OVERSCAN_ROWS * 2;
    const endVisIdx = Math.min(totalVisibleRows, startVisIdx + visibleCount);
    const topSpacerPx = startVisIdx * scaledRowHeight;
    const bottomSpacerPx = Math.max(0, (totalVisibleRows - endVisIdx) * scaledRowHeight);

    const selectedCellData: ExcelCellData | null =
      selectedCell && activeSheet?.rows[selectedCell.r]?.[selectedCell.c]
        ? activeSheet.rows[selectedCell.r][selectedCell.c]
        : null;

    const selectedAddress = selectedCell
      ? `${columnIndexToLabel(selectedCell.c)}${selectedCell.r + 1}`
      : 'A1';

    return (
      <div className="w-full h-full flex flex-col bg-[#F8FAFC] dark:bg-[#141519] overflow-hidden">
        {/* Top Toolbar: Stats + Fidelity + Search + Zoom */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-[#1C1D22] border-b border-black/[0.08] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
              <Table2 className="w-3.5 h-3.5 text-[#16A34A]" />
              {preview.sheetMetas.length} sheet
              {activeSheet ? (
                <span className="font-normal text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                  · {activeSheet.totalRows.toLocaleString('vi-VN')} dòng × {activeSheet.totalCols} cột
                </span>
              ) : null}
            </span>
            <PreviewFidelityBadge
              fidelity={preview.fidelity}
              hasMacros={preview.hasMacros}
              parseTimeMs={preview.parseTimeMs}
            />
          </div>

          <div className="flex items-center gap-2">
            {/* In-sheet Search */}
            <div className="flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-[#F3F4F6] dark:bg-[#262830] focus-within:bg-white dark:focus-within:bg-[#1E2027] apple-input-focus">
              <Search className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setSearchQuery(nextVal);
                  setMatchIndex(0);
                  if (!nextVal.trim() && scrollRef.current) {
                    scrollRef.current.scrollTop = 0;
                    scrollRef.current.scrollLeft = 0;
                    setScrollTop(0);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(e.shiftKey ? matchIndex - 1 : matchIndex + 1);
                  }
                }}
                placeholder="Tìm trong sheet..."
                aria-label="Tìm trong sheet"
                className="w-[125px] sm:w-[160px] h-full bg-transparent border-0 p-0 text-[12px] leading-none text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#9CA3AF] outline-none focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 focus-visible:ring-0 shadow-none appearance-none"
              />
              {searchQuery ? (
                <>
                  <span className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                    {searchMatches.length > 0
                      ? `${(matchIndex % searchMatches.length) + 1}/${searchMatches.length}`
                      : '0'}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToMatch(matchIndex - 1)}
                    disabled={searchMatches.length === 0}
                    className="p-0.5 text-[#4B5563] dark:text-[#D1D5DB] hover:text-black dark:hover:text-white disabled:opacity-30 cursor-pointer"
                    title="Kết quả trước"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToMatch(matchIndex + 1)}
                    disabled={searchMatches.length === 0}
                    className="p-0.5 text-[#4B5563] dark:text-[#D1D5DB] hover:text-black dark:hover:text-white disabled:opacity-30 cursor-pointer"
                    title="Kết quả tiếp theo"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setMatchIndex(0);
                      if (scrollRef.current) {
                        scrollRef.current.scrollTop = 0;
                        setScrollTop(0);
                      }
                    }}
                    className="p-0.5 text-[#6B7280] hover:text-[#111827] dark:hover:text-white cursor-pointer"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </>
              ) : null}
            </div>

            {/* Zoom */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => [...ZOOM_LEVELS].reverse().find((v) => v < z - 0.01) ?? ZOOM_LEVELS[0])
                }
                disabled={zoom <= ZOOM_LEVELS[0]}
                className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
                title="Thu nhỏ"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="min-w-[40px] text-center text-[11px] font-medium tabular-nums text-[#111827] dark:text-[#F3F4F6]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => ZOOM_LEVELS.find((v) => v > z + 0.01) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1])
                }
                disabled={zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                className="w-7 h-7 rounded-md flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer"
                title="Phóng to"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Read-Only Excel Formula Bar */}
        <div className="flex items-center gap-2 px-4 py-1.5 bg-[#F9FAFB] dark:bg-[#191B20] border-b border-black/[0.07] dark:border-white/[0.08] text-[12px] shrink-0">
          <span className="min-w-[52px] px-2 py-0.5 rounded bg-white dark:bg-[#24262E] text-center font-mono font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {selectedAddress}
          </span>
          <span className="font-serif italic text-[#6B7280] dark:text-[#9CA3AF] select-none px-1">
            fx
          </span>
          <div className="flex-1 min-w-0 truncate font-mono text-[12px] text-[#111827] dark:text-[#E5E7EB]">
            {selectedCellData?.f
              ? `=${selectedCellData.f}`
              : selectedCellData?.v || 'Chọn một ô để xem giá trị hoặc công thức lưu sẵn (chỉ đọc)'}
          </div>
          {selectedCellData?.isFormula ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E2E4A] dark:text-[#93C5FD] shrink-0">
              Giá trị lưu sẵn
            </span>
          ) : null}
        </div>

        <PreviewDiagnosticsStrip diagnostics={preview.diagnostics} />

        {/* Virtualized Spreadsheet Grid (Preserves authentic white Excel canvas in Dark Mode) */}
        <div className="flex-1 min-h-0 relative" aria-busy={isSwitchingSheet || undefined}>
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            aria-hidden={isSwitchingSheet || undefined}
            className="excel-paper-sheet absolute inset-0 overflow-auto bg-white dark:bg-white text-[#111827] dark:text-[#111827]"
          >
          {!activeSheet ? null : activeSheet.rows.length === 0 ? (
            <div className="flex items-center justify-center h-full text-[13px] text-[#6B7280]">
              Trang tính này không có dữ liệu.
            </div>
          ) : (
            <table
              className="border-collapse table-fixed bg-white dark:bg-white text-[#111827] dark:text-[#111827]"
              style={{
                fontSize: `${Math.round(12 * zoom)}px`,
                width: 'max-content',
              }}
            >
              <colgroup>
                <col style={{ width: `${Math.round(46 * zoom)}px` }} />
                {visibleColIndices.map((c) => (
                  <col
                    key={c}
                    style={{
                      width: `${Math.round((activeSheet.colWidths[c] || 100) * zoom)}px`,
                    }}
                  />
                ))}
              </colgroup>

              <thead className="sticky top-0 z-20 bg-[#F3F4F6]">
                <tr>
                  <th className="sticky left-0 z-30 bg-[#E5E7EB] border-b border-r border-[#CBD5E1] text-center text-[11px] font-semibold text-[#4B5563] h-7 select-none">
                    #
                  </th>
                  {visibleColIndices.map((c) => (
                    <th
                      key={c}
                      className="border-b border-r border-[#CBD5E1] bg-[#F3F4F6] text-center text-[11px] font-semibold text-[#374151] h-7 px-1.5 select-none"
                    >
                      {columnIndexToLabel(c)}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {topSpacerPx > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={visibleColIndices.length + 1}
                      style={{ height: `${topSpacerPx}px`, padding: 0, border: 'none' }}
                    />
                  </tr>
                ) : null}

                {visibleRowIndices.slice(startVisIdx, endVisIdx).map((r) => {
                  const row = activeSheet.rows[r];
                  const rowH = Math.round((activeSheet.rowHeights[r] || ROW_HEIGHT_DEFAULT) * zoom);
                  const isFrozenRow = r < activeSheet.frozenRows;
                  return (
                    <tr
                      key={r}
                      style={{ height: `${rowH}px` }}
                      className={isFrozenRow ? 'bg-[#F8FAFC]' : undefined}
                    >
                      <td className="sticky left-0 z-10 bg-[#F3F4F6] border-b border-r border-[#CBD5E1] text-center text-[11px] font-medium text-[#6B7280] select-none tabular-nums">
                        {r + 1}
                      </td>
                      {visibleColIndices.map((c) => {
                        const cell = row?.[c];
                        if (cell?.hidden) return null;

                        const isSelected = selectedCell?.r === r && selectedCell?.c === c;
                        const isMatch =
                          activeMatch?.r === r && activeMatch?.c === c;

                        const style: React.CSSProperties = {
                          fontWeight: cell?.bold ? 600 : 400,
                          fontStyle: cell?.italic ? 'italic' : undefined,
                          textDecoration: [
                            cell?.underline ? 'underline' : '',
                            cell?.strike ? 'line-through' : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined,
                          color: isMatch
                            ? '#111827'
                            : resolveReadableCellTextColor(cell?.bgColor, cell?.color),
                          backgroundColor: isMatch
                            ? '#FEF08A'
                            : cell?.bgColor || undefined,
                          textAlign: cell?.align || 'left',
                          verticalAlign: cell?.vAlign || 'middle',
                          fontSize: cell?.fontSize
                            ? `${Math.round(cell.fontSize * 1.18 * zoom)}px`
                            : undefined,
                          borderTop: cell?.borderTop,
                          borderRight: cell?.borderRight || '1px solid #E2E8F0',
                          borderBottom: cell?.borderBottom || '1px solid #E2E8F0',
                          borderLeft: cell?.borderLeft,
                          whiteSpace: cell?.wrap ? 'pre-wrap' : 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          outline: isSelected ? '2px solid #0071e3' : undefined,
                          outlineOffset: isSelected ? '-2px' : undefined,
                        };

                        return (
                          <td
                            key={c}
                            data-excel-cell={`${r}-${c}`}
                            colSpan={cell?.colSpan}
                            rowSpan={cell?.rowSpan}
                            style={style}
                            onClick={() => setSelectedCell({ r, c })}
                            className="px-2 py-0.5 cursor-cell"
                            title={cell?.formulaCacheMissing ? 'Công thức chưa có kết quả tính sẵn trong tệp; Buyo không tính lại.' : cell?.v || undefined}
                          >
                            {cell?.v ?? ''}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}

                {bottomSpacerPx > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={visibleColIndices.length + 1}
                      style={{ height: `${bottomSpacerPx}px`, padding: 0, border: 'none' }}
                    />
                  </tr>
                ) : null}
              </tbody>
            </table>
          )}
          </div>
          {(isSwitchingSheet || !activeSheet) && (
            <div role="status" className="absolute inset-0 z-40 flex items-center justify-center gap-2 bg-white/95 text-[13px] text-[#4B5563]">
              <SFArrowClockwise size={16} aria-hidden="true" className="apple-continuous-spin text-[#0071e3]" />
              Đang nạp trang tính...
            </div>
          )}
        </div>

        {/* Bottom Worksheet Tabs Bar (Displays ALL sheets, zero 20-sheet drop) */}
        <div className="flex items-center gap-1 px-3 py-1.5 bg-[#F1F5F9] dark:bg-[#1B1D23] border-t border-black/[0.08] dark:border-white/[0.08] overflow-x-auto shrink-0">
          {preview.sheetMetas.map((meta) => {
            const isActive = meta.index === preview.activeSheetIndex;
            return (
              <button
                key={`${meta.index}-${meta.name}`}
                type="button"
                onClick={() => {
                  setSelectedCell(null);
                  setSearchQuery('');
                  setMatchIndex(0);
                  if (scrollRef.current) {
                    scrollRef.current.scrollTop = 0;
                    setScrollTop(0);
                  }
                  onSelectSheet(meta.index);
                }}
                className={`px-3 py-1 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-white dark:bg-[#2A2D36] text-[#16A34A] dark:text-[#4ADE80] font-semibold'
                    : 'text-[#4B5563] dark:text-[#9CA3AF] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                }`}
                title={`${meta.name} (${meta.totalRows.toLocaleString('vi-VN')} dòng × ${meta.totalCols} cột)`}
              >
                {meta.name}
                {meta.hidden ? ' (ẩn)' : ''}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
);

ExcelSpreadsheetViewer.displayName = 'ExcelSpreadsheetViewer';
