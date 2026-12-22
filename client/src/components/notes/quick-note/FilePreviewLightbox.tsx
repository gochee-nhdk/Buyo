import React from 'react';
import { cn } from '@/lib/utils';
import {
  SFPencil,
  SFArrowDownToLine,
  SFTrash,
  SFArrowDownRightAndArrowUpLeft,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowClockwise,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { attachmentService } from '@/services/attachmentService';
import { toSafeMediaUrl } from '@/lib/htmlText';
import { saveOrDownloadFile } from '@/lib/platform';
import type { NoteImageAttachment } from '@/types/workspace';
import { getAppleDocSvg } from './noteHelpers';
import type {
  ExcelSheetPreview,
  DocxBlock,
  DocxRun,
  PptxSlide,
} from './documentParsers';

export interface FilePreviewData {
  fileId?: string;
  url: string;
  name: string;
  ext: string;
  size: string;
}

export interface FilePreviewLightboxProps {
  isOpen: boolean;
  currentFilePreview: FilePreviewData | null;
  isPreviewFullscreen: boolean;
  isPreviewLoading: boolean;
  previewBlobUrl: string | null;
  previewTextContent: string | null;
  excelPreview: { sheets: ExcelSheetPreview[]; activeSheetIndex: number } | null;
  docxPreview: DocxBlock[] | null;
  pptxPreview: PptxSlide[] | null;
  onClose: () => void;
  onToggleFullscreen: () => void;
  onSelectExcelSheet: (index: number) => void;
  onEditImage: (image: NoteImageAttachment) => void;
  onDeleteFile: (url: string, name: string, fileId?: string) => void;
}

/** Converts 0-based column index to Excel letter(s): 0->A, 25->Z, 26->AA */
const getExcelColLabel = (index: number): string => {
  let n = index;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
};

const renderDocxRuns = (runs?: DocxRun[], fallbackText?: string): React.ReactNode => {
  if (!runs || runs.length === 0) return fallbackText || null;
  return runs.map((run, i) => {
    if (run.br) return <br key={i} />;
    if (run.tab) return <span key={i} className="inline-block w-8" />;
    if (run.imageUrl) {
      return (
        <img
          key={i}
          src={run.imageUrl}
          alt="Hình ảnh trong tài liệu"
          className="inline-block max-w-full h-auto my-2 rounded-sm"
        />
      );
    }
    const style: React.CSSProperties = {};
    if (run.color) style.color = run.color;
    if (run.highlight) {
      style.backgroundColor = run.highlight;
      style.padding = '0 2px';
      style.borderRadius = '2px';
    }
    if (run.fontSize) style.fontSize = `${run.fontSize}px`;
    if (run.fontFamily) style.fontFamily = `"${run.fontFamily}", "Times New Roman", serif`;

    return (
      <span
        key={i}
        style={style}
        className={cn(
          run.bold && 'font-bold',
          run.italic && 'italic',
          run.underline && 'underline underline-offset-2',
          run.strike && 'line-through'
        )}
      >
        {run.text}
      </span>
    );
  });
};

const renderDocxBlock = (b: DocxBlock, idx: number, inTableCell = false): React.ReactNode => {
  if (b.type === 'pagebreak') {
    return (
      <div
        key={idx}
        className="my-8 flex items-center gap-3 select-none"
        aria-label="Ngắt trang"
      >
        <div className="flex-1 h-px bg-black/12" />
        <span className="text-[10.5px] font-medium text-[#6e6e73] tracking-wide">
          Ngắt trang
        </span>
        <div className="flex-1 h-px bg-black/12" />
      </div>
    );
  }

  const alignClass =
    b.align === 'center'
      ? 'text-center'
      : b.align === 'right'
      ? 'text-right'
      : b.align === 'justify'
      ? 'text-justify'
      : 'text-left';

  const blockStyle: React.CSSProperties = {};
  if (b.spaceBefore != null) blockStyle.marginTop = `${b.spaceBefore}px`;
  if (b.spaceAfter != null) blockStyle.marginBottom = `${b.spaceAfter}px`;
  if (b.indentLeft != null && b.indentLeft > 0) blockStyle.paddingLeft = `${b.indentLeft}px`;
  if (b.firstLineIndent != null && b.firstLineIndent > 0 && !inTableCell) {
    blockStyle.textIndent = `${b.firstLineIndent}px`;
  }
  if (b.lineHeight != null) blockStyle.lineHeight = b.lineHeight;

  if (b.type === 'h1') {
    return (
      <h1
        key={idx}
        style={blockStyle}
        className={cn(
          'text-[21px] font-bold text-[#1d1d1f] pt-2 pb-1.5 tracking-tight',
          alignClass
        )}
      >
        {renderDocxRuns(b.runs, b.text)}
      </h1>
    );
  }
  if (b.type === 'h2') {
    return (
      <h2
        key={idx}
        style={blockStyle}
        className={cn(
          'text-[17.5px] font-bold text-[#1d1d1f] pt-2 pb-1 tracking-tight',
          alignClass
        )}
      >
        {renderDocxRuns(b.runs, b.text)}
      </h2>
    );
  }
  if (b.type === 'h3') {
    return (
      <h3
        key={idx}
        style={blockStyle}
        className={cn(
          'text-[15px] font-semibold text-[#1d1d1f] pt-1.5',
          alignClass
        )}
      >
        {renderDocxRuns(b.runs, b.text)}
      </h3>
    );
  }
  if (b.type === 'li') {
    return (
      <div
        key={idx}
        style={blockStyle}
        className="flex items-start gap-2.5 text-[14px] leading-[1.65] text-[#1d1d1f] pl-4"
      >
        <span className="text-[#1d1d1f] select-none mt-[1px]">•</span>
        <span className={cn('flex-1', alignClass)}>{renderDocxRuns(b.runs, b.text)}</span>
      </div>
    );
  }
  if (b.type === 'table') {
    if (b.richTableRows && b.richTableRows.length > 0) {
      const hasBorders = Boolean(b.tableHasBorders);
      return (
        <div key={idx} className={cn('overflow-x-auto', hasBorders ? 'my-4' : 'my-2')}>
          <table className="w-full border-collapse table-fixed">
            {b.tableColWidths && b.tableColWidths.length > 0 && (
              <colgroup>
                {b.tableColWidths.map((w, ci) => (
                  <col key={ci} style={{ width: `${w}%` }} />
                ))}
              </colgroup>
            )}
            <tbody>
              {b.richTableRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => {
                    if (cell.hidden) return null;
                    const cellStyle: React.CSSProperties = {
                      verticalAlign: cell.vAlign || 'top',
                    };
                    if (cell.bgColor) cellStyle.backgroundColor = cell.bgColor;
                    if (cell.widthPercent && !b.tableColWidths) {
                      cellStyle.width = `${cell.widthPercent}%`;
                    }
                    if (hasBorders) {
                      cellStyle.borderTop = cell.borderTop === 'none' ? 'none' : cell.borderTop || '1px solid #c7c7cc';
                      cellStyle.borderRight = cell.borderRight === 'none' ? 'none' : cell.borderRight || '1px solid #c7c7cc';
                      cellStyle.borderBottom = cell.borderBottom === 'none' ? 'none' : cell.borderBottom || '1px solid #c7c7cc';
                      cellStyle.borderLeft = cell.borderLeft === 'none' ? 'none' : cell.borderLeft || '1px solid #c7c7cc';
                    }
                    return (
                      <td
                        key={cIdx}
                        colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                        rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                        style={cellStyle}
                        className={cn(
                          'text-[13.5px] leading-[1.55] text-[#1d1d1f] break-words',
                          hasBorders ? 'px-2.5 py-1.5' : 'px-1.5 py-1'
                        )}
                      >
                        <div className="space-y-1">
                          {cell.blocks.map((cb, bi) => renderDocxBlock(cb, bi, true))}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (b.tableRows) {
      return (
        <div key={idx} className="overflow-x-auto my-4">
          <table className="w-full border-collapse text-[13px] text-[#1d1d1f] border border-[#c7c7cc]">
            <tbody>
              {b.tableRows.map((tr, rIdx) => (
                <tr key={rIdx}>
                  {tr.map((tc, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-2.5 py-1.5 border border-[#c7c7cc]"
                    >
                      {tc}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
  }

  return (
    <p
      key={idx}
      style={blockStyle}
      className={cn(
        inTableCell ? 'text-[13.5px] leading-[1.5]' : 'text-[14.5px] leading-[1.7]',
        'text-[#1d1d1f] whitespace-pre-wrap',
        b.bold && 'font-bold',
        alignClass
      )}
    >
      {renderDocxRuns(b.runs, b.text)}
    </p>
  );
};

export const FilePreviewLightbox: React.FC<FilePreviewLightboxProps> = React.memo(
  ({
    isOpen,
    currentFilePreview,
    isPreviewFullscreen,
    isPreviewLoading,
    previewBlobUrl,
    previewTextContent,
    excelPreview,
    docxPreview,
    pptxPreview,
    onClose,
    onToggleFullscreen,
    onSelectExcelSheet,
    onEditImage,
    onDeleteFile,
  }) => {
    const triggerDownload = (file: FilePreviewData) => {
      if (file.fileId) {
        void attachmentService.downloadAttachment(file.fileId, file.name);
      } else {
        const dlUrl = previewBlobUrl || file.url;
        void saveOrDownloadFile({
          ...(dlUrl.startsWith('data:') ? { dataUrl: dlUrl } : { url: dlUrl }),
          filename: file.name,
        });
      }
    };

    const extLower = currentFilePreview?.ext.toLowerCase() || '';

    return (
      <AppleLiquidDialog
        isOpen={isOpen}
        onClose={onClose}
        zIndex={10010}
        title={currentFilePreview ? `Xem trước tệp ${currentFilePreview.name}` : 'Xem trước tệp'}
        overlayClassName={cn(
          'transition-[padding] duration-spatial ease-fluid',
          isPreviewFullscreen ? 'p-0 sm:p-0' : 'p-3 sm:p-6'
        )}
        contentClassName={cn(
          'relative bg-white dark:bg-[#1c1c20] flex flex-col overflow-hidden transition-[width,height,max-width,max-height,border-radius,box-shadow] duration-spatial ease-fluid will-change-[width,height,max-width,max-height,border-radius]',
          isPreviewFullscreen
            ? 'w-full max-w-[100vw] h-[100dvh] max-h-[100dvh] pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] rounded-none shadow-none border-0'
            : 'w-full max-w-[1024px] h-[86dvh] max-h-[860px] rounded-[22px] shadow-[0_28px_72px_-12px_rgba(0,0,0,0.42),0_6px_20px_rgba(0,0,0,0.12)] border border-black/[0.08] dark:border-white/[0.12]'
        )}
      >
        {currentFilePreview && (
          <>
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-black/[0.07] dark:border-white/[0.1] bg-[#fafafb] dark:bg-[#222226] shrink-0">
              <div className="flex items-center gap-3 min-w-0 pr-3">
                <div
                  className="shrink-0"
                  dangerouslySetInnerHTML={{ __html: getAppleDocSvg(currentFilePreview.ext) }}
                />
                <div className="min-w-0">
                  <h3
                    className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] truncate"
                    title={currentFilePreview.name}
                  >
                    {currentFilePreview.name}
                  </h3>
                  <p className="text-[11px] font-medium text-[#86868b] tabular-nums mt-0.5">
                    {currentFilePreview.ext.toUpperCase()}
                    {currentFilePreview.size && ` • ${currentFilePreview.size}`}
                    {extLower === 'docx' && docxPreview && ` • ${docxPreview.length} khối nội dung`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(extLower) && (
                  <button
                    type="button"
                    onClick={() =>
                      onEditImage({
                        id: currentFilePreview.fileId || 'img_' + Date.now(),
                        url: previewBlobUrl || currentFilePreview.url,
                        name: currentFilePreview.name,
                        size:
                          typeof currentFilePreview.size === 'number'
                            ? currentFilePreview.size
                            : undefined,
                        createdAt: new Date().toISOString(),
                      })
                    }
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.15] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white transition-[transform,background-color,color] duration-160 ease-spring hover:scale-105 active:scale-90 cursor-pointer shrink-0"
                    aria-label="Chỉnh sửa hình ảnh"
                    title="Chỉnh sửa hình ảnh"
                  >
                    <SFPencil size={14} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => triggerDownload(currentFilePreview)}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.15] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white transition-[transform,background-color,color] duration-160 ease-spring hover:scale-105 active:scale-90 cursor-pointer shrink-0"
                  aria-label="Tải xuống tệp tin"
                  title="Tải xuống tệp tin"
                >
                  <SFArrowDownToLine size={14} />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onDeleteFile(
                      currentFilePreview.url,
                      currentFilePreview.name,
                      currentFilePreview.fileId
                    )
                  }
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-rose-500/12 text-[#48484a] hover:text-rose-600 dark:text-[#ebebf5] dark:hover:text-rose-400 transition-[transform,background-color,color] duration-160 ease-spring hover:scale-105 active:scale-90 cursor-pointer shrink-0"
                  aria-label="Xóa tệp này khỏi ghi chú"
                  title="Xóa tệp này khỏi ghi chú"
                >
                  <SFTrash size={14} />
                </button>

                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#0071e3]/12 text-[#48484a] hover:text-[#0071e3] dark:text-[#ebebf5] dark:hover:text-[#4da6ff] transition-[transform,background-color,color] duration-160 ease-spring hover:scale-105 active:scale-90 cursor-pointer shrink-0"
                  aria-label={isPreviewFullscreen ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
                  title={isPreviewFullscreen ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
                >
                  <span
                    className={cn(
                      'inline-flex transition-transform duration-240 ease-smooth',
                      isPreviewFullscreen && 'scale-95'
                    )}
                  >
                    {isPreviewFullscreen ? (
                      <SFArrowDownRightAndArrowUpLeft size={14} />
                    ) : (
                      <SFArrowUpLeftAndArrowDownRight size={14} />
                    )}
                  </span>
                </button>

                <CloseButton
                  onClick={onClose}
                  size="md"
                  className="w-8 h-8 min-w-[32px] min-h-[32px] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.16] text-[#48484a] hover:text-[#1d1d1f] dark:text-[#ebebf5] dark:hover:text-white border-0 transition-[transform,background-color,color] duration-160 ease-spring hover:scale-105 active:scale-90"
                  title="Đóng xem trước (Esc)"
                />
              </div>
            </div>

            {/* Preview Body */}
            <div
              className={cn(
                'flex-1 min-h-0 overflow-auto bg-[#eceef2] dark:bg-[#111114]',
                ['docx', 'xlsx', 'xls', 'pdf', 'pptx'].includes(extLower)
                  ? 'p-0 flex flex-col'
                  : 'p-3 sm:p-4 flex items-center justify-center'
              )}
            >
              {isPreviewLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-[#86868b] space-y-3">
                  <SFArrowClockwise className="w-7 h-7 animate-spin text-[#0071e3]" />
                  <span className="text-[13px] font-medium">
                    Đang giải nạp và chuẩn bị xem trước tệp...
                  </span>
                </div>
              ) : extLower === 'pdf' ? (
                <iframe
                  key={previewBlobUrl || currentFilePreview.url}
                  src={toSafeMediaUrl(previewBlobUrl || currentFilePreview.url, { allowPdf: true })}
                  className="w-full h-full border-0 bg-white"
                  title={currentFilePreview.name}
                />
              ) : ['xlsx', 'xls'].includes(extLower) ? (
                excelPreview && excelPreview.sheets.length > 0 ? (
                  <div className="w-full h-full flex flex-col bg-white dark:bg-[#18181c] overflow-hidden">
                    {/* Sheet Tabs Bar */}
                    <div className="flex items-center justify-between px-3 py-2 border-b border-black/[0.08] dark:border-white/[0.1] bg-[#f7f7f9] dark:bg-[#202024] overflow-x-auto shrink-0">
                      <div className="flex items-center gap-1 min-w-0">
                        {excelPreview.sheets.map((s, idx) => {
                          const active = excelPreview.activeSheetIndex === idx;
                          return (
                            <button
                              key={s.name + idx}
                              type="button"
                              onClick={() => onSelectExcelSheet(idx)}
                              className={cn(
                                'px-3 py-1 rounded-full text-[12px] whitespace-nowrap cursor-pointer active:scale-[0.97] transition-[transform,background-color,color] duration-150 ease-spring',
                                active
                                  ? 'bg-[#217346] text-white font-semibold shadow-2xs'
                                  : 'text-[#55555a] dark:text-[#b0b0b5] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] font-medium'
                              )}
                            >
                              {s.name}
                            </button>
                          );
                        })}
                      </div>
                      {excelPreview.sheets[excelPreview.activeSheetIndex] && (
                        <span className="text-[11px] font-medium text-[#86868b] tabular-nums shrink-0 ml-3">
                          {excelPreview.sheets[excelPreview.activeSheetIndex].totalRows} dòng •{' '}
                          {excelPreview.sheets[excelPreview.activeSheetIndex].totalCols} cột
                        </span>
                      )}
                    </div>

                    {/* Authentic Excel Grid */}
                    <div className="flex-1 overflow-auto scrollbar-thin bg-white dark:bg-[#18181c]">
                      {(() => {
                        const curSheet = excelPreview.sheets[excelPreview.activeSheetIndex];
                        if (!curSheet || curSheet.rows.length === 0) {
                          return (
                            <div className="p-10 text-center text-[#86868b] text-[13px]">
                              Trang tính trống không có dữ liệu
                            </div>
                          );
                        }
                        const colCount = curSheet.colWidths?.length || curSheet.totalCols || curSheet.rows[0]?.length || 1;
                        return (
                          <table className="border-collapse table-fixed text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                            <colgroup>
                              <col style={{ width: '42px' }} />
                              {Array.from({ length: colCount }).map((_, cIdx) => (
                                <col
                                  key={cIdx}
                                  style={{ width: `${curSheet.colWidths?.[cIdx] ?? 120}px` }}
                                />
                              ))}
                            </colgroup>
                            <thead>
                              <tr className="sticky top-0 z-20 bg-[#f3f4f6] dark:bg-[#25252a]">
                                <th className="sticky left-0 z-30 w-[42px] h-6 px-1 text-center text-[10.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] bg-[#e9ebef] dark:bg-[#2a2a30] border-r border-b border-[#d0d5dd] dark:border-white/15 select-none">
                                  #
                                </th>
                                {Array.from({ length: colCount }).map((_, cIdx) => (
                                  <th
                                    key={cIdx}
                                    className="h-6 px-2 text-center text-[11px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] border-r border-b border-[#d0d5dd] dark:border-white/15 whitespace-nowrap select-none"
                                  >
                                    {getExcelColLabel(cIdx)}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {curSheet.rows.map((row, rIdx) => {
                                const richRow = curSheet.cells?.[rIdx];
                                const rowH = curSheet.rowHeights?.[rIdx];
                                return (
                                  <tr
                                    key={rIdx}
                                    style={rowH ? { height: `${rowH}px` } : undefined}
                                  >
                                    <td className="sticky left-0 z-10 px-1.5 py-1 text-center text-[10.5px] tabular-nums text-[#6e6e73] dark:text-[#98989f] border-r border-b border-[#d0d5dd] dark:border-white/12 bg-[#f3f4f6] dark:bg-[#222227] select-none">
                                      {rIdx + 1}
                                    </td>
                                    {Array.from({ length: colCount }).map((_, cIdx) => {
                                      const cell = richRow?.[cIdx];
                                      if (cell?.hidden) return null;
                                      const style: React.CSSProperties = {};
                                      if (cell?.bgColor) style.backgroundColor = cell.bgColor;
                                      if (cell?.color) style.color = cell.color;
                                      if (cell?.fontSize) style.fontSize = `${cell.fontSize}px`;
                                      if (cell?.align) style.textAlign = cell.align;
                                      if (cell?.vAlign) style.verticalAlign = cell.vAlign;
                                      if (cell?.borders) {
                                        if (cell.borders.top) style.borderTop = cell.borders.top;
                                        if (cell.borders.right) style.borderRight = cell.borders.right;
                                        if (cell.borders.bottom) style.borderBottom = cell.borders.bottom;
                                        if (cell.borders.left) style.borderLeft = cell.borders.left;
                                      }
                                      const val = cell ? cell.text : String(row[cIdx] ?? '');
                                      return (
                                        <td
                                          key={cIdx}
                                          rowSpan={cell?.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
                                          colSpan={cell?.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                                          style={style}
                                          className={cn(
                                            'px-2.5 py-1 border-r border-b border-[#e5e7eb] dark:border-white/[0.08] overflow-hidden text-ellipsis',
                                            cell?.wrapText ? 'whitespace-pre-wrap break-words' : 'whitespace-nowrap',
                                            cell?.bold && 'font-semibold',
                                            cell?.italic && 'italic',
                                            cell?.underline && 'underline'
                                          )}
                                          title={val}
                                        >
                                          {val}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  <div className="p-8 text-center text-[#86868b] text-[13px]">
                    Không thể nạp nội dung trang tính
                  </div>
                )
              ) : extLower === 'docx' && docxPreview && docxPreview.length > 0 ? (
                <div className="w-full flex-1 overflow-y-auto bg-[#e8e8ed] dark:bg-[#141417] py-6 sm:py-10 px-3 sm:px-8 flex justify-center items-start">
                  <div
                    className={cn(
                      'docx-paper-sheet w-full transition-[max-width] duration-spatial ease-fluid rounded-[8px] border border-black/[0.08] dark:border-white/[0.12] px-8 sm:px-14 md:px-16 py-10 sm:py-14 shadow-[0_8px_30px_rgba(0,0,0,0.08),0_1px_3px_rgba(0,0,0,0.04)] dark:shadow-[0_20px_56px_rgba(0,0,0,0.68)] text-left select-text space-y-2.5 shrink-0 h-fit',
                      isPreviewFullscreen ? 'max-w-[960px]' : 'max-w-[794px]'
                    )}
                    style={{
                      backgroundColor: '#ffffff',
                      color: '#1d1d1f',
                      fontFamily: '"Times New Roman", "SF Pro Text", Georgia, serif',
                    }}
                  >
                    {docxPreview.map((b, idx) => renderDocxBlock(b, idx))}
                  </div>
                </div>
              ) : extLower === 'pptx' && pptxPreview && pptxPreview.length > 0 ? (
                <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                  {pptxPreview.map((s) => (
                    <div
                      key={s.slideNum}
                      className={cn(
                        'mx-auto transition-[max-width] duration-300 rounded-2xl bg-white dark:bg-[#1a1a20] border border-black/10 dark:border-white/10 p-6 shadow-md text-left space-y-2.5',
                        isPreviewFullscreen ? 'max-w-5xl' : 'max-w-2xl'
                      )}
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-black/[0.06] dark:border-white/10">
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#d24726]/12 text-[#d24726]">
                          Trang chiếu {s.slideNum}
                        </span>
                        <span className="text-[11px] text-[#86868b]">PowerPoint Slide</span>
                      </div>
                      {s.texts.map((t, tIdx) => (
                        <p
                          key={tIdx}
                          className={
                            tIdx === 0
                              ? 'text-[16px] font-bold text-[#1d1d1f] dark:text-white pt-1'
                              : 'text-[13px] text-[#48484a] dark:text-[#d1d1d6] pl-3'
                          }
                        >
                          {tIdx > 0 && <span className="text-[#d24726] mr-1.5">•</span>}
                          {t}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              ) : ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'].includes(extLower) ? (
                <img
                  src={toSafeMediaUrl(previewBlobUrl || currentFilePreview.url)}
                  alt={currentFilePreview.name}
                  className="max-w-full max-h-full object-contain rounded-xl shadow-md"
                />
              ) : previewTextContent != null ? (
                <pre
                  className={cn(
                    'w-full h-full bg-white dark:bg-[#1a1a20] rounded-xl border border-black/[0.08] dark:border-white/10 p-4 text-[12.5px] font-mono text-[#1d1d1f] dark:text-[#f5f5f7] overflow-auto whitespace-pre-wrap select-text',
                    isPreviewFullscreen ? 'max-w-none' : 'max-w-4xl'
                  )}
                >
                  {previewTextContent}
                </pre>
              ) : (
                <div className="text-center p-8 text-[#86868b] text-[13px]">
                  Không hỗ trợ xem trước định dạng này. Vui lòng tải xuống để mở tệp.
                </div>
              )}
            </div>
          </>
        )}
      </AppleLiquidDialog>
    );
  }
);
