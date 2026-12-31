import React from 'react';
import { buildSafeZaloUrl, cn, sanitizeUrl } from '@/lib/utils';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFDocumentOnDocument,
  SFEnvelope,
  SFMagnifyingglass,
  SFPlus,
  SFSquareOnSquare,
  SFXmark,
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import {
  SFArrowUpRight,
  SFBuilding2,
  SFLink,
  SFListBulletRectangle,
  SFPhone,
  SFTextAlignleft,
} from 'sf-symbols-lib';
import type { LiveTextStatus } from '@/components/notes/LiveTextOverlay';
import { extractSmartChipsFromText } from '@/services/smartChips';

interface OcrSideInspectorProps {
  isExiting: boolean;
  liveTextStatus: LiveTextStatus;
  liveTextScanning: boolean;
  liveTextCopied: boolean;
  ocrInspectorTab: 'entities' | 'text';
  onChangeTab: (tab: 'entities' | 'text') => void;
  ocrSearchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  ocrTextViewMode: 'lines' | 'edit';
  onToggleTextViewMode: () => void;
  ocrDraftText: string;
  onChangeDraftText: (value: string) => void;
  copiedOcrKey: string | null;
  onCopySnippet: (text: string, key: string, message: string) => void | Promise<void>;
  onCopyAllText: () => void | Promise<void>;
  onCopyTabularText: () => void | Promise<void>;
  onInsertIntoActiveNote: () => void;
  onRetryScan: () => void;
  onAiScan: (mode: 'text' | 'image') => void;
  onClose: () => void;
}

export const OcrSideInspector: React.FC<OcrSideInspectorProps> = React.memo(
  ({
    isExiting,
    liveTextStatus,
    liveTextScanning,
    liveTextCopied,
    ocrInspectorTab,
    onChangeTab,
    ocrSearchQuery,
    onChangeSearchQuery,
    ocrTextViewMode,
    onToggleTextViewMode,
    ocrDraftText,
    onChangeDraftText,
    copiedOcrKey,
    onCopySnippet,
    onCopyAllText,
    onCopyTabularText,
    onInsertIntoActiveNote,
    onRetryScan,
    onAiScan,
    onClose,
  }) => {
    const allChips = React.useMemo(() => {
      const trimmedDraft = ocrDraftText.trim();
      const trimmedFull = (liveTextStatus.fullText || '').trim();
      if (trimmedDraft && trimmedDraft !== trimmedFull) {
        return extractSmartChipsFromText(trimmedDraft, { unverifiedOcr: true });
      }
      return liveTextStatus.smartChips || [];
    }, [ocrDraftText, liveTextStatus.fullText, liveTextStatus.smartChips]);
    const urlChips = allChips.filter((c) => c.type === 'url');
    const emailChips = allChips.filter((c) => c.type === 'email');
    const phoneChips = allChips.filter((c) => c.type === 'phone');
    const storeChips = allChips.filter((c) => c.type === 'store');
    const moneyChips = allChips.filter((c) => c.type === 'money');
    const bankChips = allChips.filter((c) => c.type === 'bank');
    const dateChips = allChips.filter((c) => c.type === 'date');
    const poSkuChips = React.useMemo(() => {
      const source = (ocrDraftText || liveTextStatus.fullText || '').slice(0, 12_000);
      const matches = source.match(/\b(?:PO|SKU)[-_]?[A-Z0-9]{3,16}\b/gi) || [];
      const seen = new Set<string>();
      const items: Array<{ value: string; label: string }> = [];
      for (const m of matches) {
        const norm = m.toUpperCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        items.push({ value: norm, label: norm });
        if (items.length >= 12) break;
      }
      return items;
    }, [ocrDraftText, liveTextStatus.fullText]);
    const totalEntities = allChips.length + poSkuChips.length;
    const rawLines = (ocrDraftText || liveTextStatus.fullText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const q = ocrSearchQuery.trim().toLowerCase();
    const filteredLines = q ? rawLines.filter((l) => l.toLowerCase().includes(q)) : rawLines;

    return (
      <aside
        data-testid="ocr-extractor-panel"
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'absolute inset-x-2 bottom-2 lg:relative lg:inset-auto lg:my-3 lg:mr-4 lg:shrink-0 w-auto lg:w-[328px] max-h-[54dvh] lg:max-h-[min(78dvh,640px)] rounded-[20px] bg-[#18181e] shadow-[0_24px_64px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,255,255,0.18)] text-white flex flex-col overflow-hidden z-30 pointer-events-auto antialiased',
          isExiting ? 'apple-inspector-exit pointer-events-none' : 'apple-inspector-enter'
        )}
      >
        {/* Inspector Header */}
        <div className="px-3.5 py-2.5 border-b border-white/[0.09] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-semibold tracking-[-0.015em] text-white truncate">
              Trích xuất văn bản
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0',
                liveTextStatus.engine === 'neural'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : liveTextStatus.engine === 'gemini'
                    ? 'bg-[#0A84FF]/20 text-[#7CC4FF]'
                    : 'bg-white/[0.09] text-white/75'
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'w-1.5 h-1.5 rounded-full shrink-0',
                  liveTextStatus.engine === 'neural'
                    ? 'bg-[#30D158]'
                    : liveTextStatus.engine === 'gemini'
                      ? 'bg-[#64D2FF]'
                      : 'bg-white/50'
                )}
              />
              {liveTextStatus.engine === 'neural'
                ? liveTextStatus.latencyMs
                  ? `Neural OCR ${liveTextStatus.latencyMs}ms`
                  : 'Neural OCR'
                : liveTextStatus.engine === 'gemini'
                  ? 'AI Vision'
                  : 'Offline OCR'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRetryScan}
              className="w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-popover ease-spring cursor-pointer touch-manipulation"
              title="Quét lại ảnh này"
              aria-label="Quét lại OCR"
            >
              <SFArrowClockwise size={13} className={liveTextScanning ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-popover ease-spring cursor-pointer touch-manipulation"
              title="Đóng bảng trích xuất"
              aria-label="Đóng bảng trích xuất"
            >
              <SFXmark size={12} />
            </button>
          </div>
        </div>
        <div className="px-3.5 py-2 border-b border-white/[0.09] shrink-0 space-y-2">
          <p className="text-[10.5px] text-white/65">OCR mặc định trên máy. Chỉ dùng AI nếu đồng ý gửi dữ liệu tới nhà cung cấp API; vùng chữ AI chỉ ước lượng.</p>
          {liveTextStatus.state==='empty' && <p role="status" className="text-[11px] text-white/75">Chưa đọc được chữ trên máy. Bạn có thể quét lại hoặc chủ động gửi ảnh đến AI.</p>}
          {liveTextStatus.state==='error' && <p role="alert" className="text-[11px] text-amber-200">{liveTextStatus.error || 'Lượt quét chưa hoàn tất.'}</p>}
          {liveTextStatus.qualityNotice && <p role="status" className="rounded-lg bg-amber-400/10 text-amber-200 px-2 py-1.5 text-[11px] leading-relaxed">{liveTextStatus.qualityNotice}</p>}
          <div className="flex gap-1.5">
            <button type="button" disabled={liveTextScanning || liveTextStatus.state === 'refining'}
              onClick={() => onAiScan('image')}
              className="flex-1 min-w-0 rounded-full bg-[#0A84FF]/20 px-2 py-1.5 text-[11px] font-semibold text-[#7CC4FF] hover:bg-[#0A84FF]/30 disabled:opacity-40 transition-colors duration-micro"
              title="Gửi ảnh này đến nhà cung cấp AI để tìm thêm vùng chữ">Gửi ảnh đến AI</button>
            <button type="button" disabled={liveTextScanning || liveTextStatus.state === 'refining' || !liveTextStatus.fullText.trim()}
              onClick={() => onAiScan('text')}
              className="flex-1 min-w-0 rounded-full bg-white/10 px-2 py-1.5 text-[11px] font-semibold text-white/90 hover:bg-white/15 disabled:opacity-40 transition-colors duration-micro"
              title="Gửi các dòng chữ chưa chắc chắn đến AI để sửa dấu, không gửi ảnh">Gửi chữ sửa dấu</button>
          </div>
        </div>


        {/* Apple Sliding Pill Segmented Control: Thông tin nhanh vs Toàn bộ văn bản */}
        <div className="px-3 pt-2.5 pb-1.5 shrink-0">
          <div
            role="tablist"
            aria-label="Chế độ xem trích xuất"
            className="relative grid grid-cols-2 p-1 rounded-full bg-white/[0.07] select-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#0A84FF] shadow-[0_2px_10px_rgba(10,132,255,0.42),inset_0_1px_0_rgba(255,255,255,0.25)] transition-transform duration-popover ease-spring',
                ocrInspectorTab === 'text' ? 'translate-x-full' : 'translate-x-0'
              )}
            />
            <button
              role="tab"
              aria-selected={ocrInspectorTab === 'entities'}
              type="button"
              onClick={() => onChangeTab('entities')}
              className={cn(
                'relative z-10 h-8 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer',
                ocrInspectorTab === 'entities'
                  ? 'text-white font-semibold'
                  : 'text-white/70 hover:text-white'
              )}
            >
              <span>Thông tin nhanh</span>
              <span
                className={cn(
                  'px-1.5 py-0.5 leading-none rounded-full text-[10px] font-semibold tabular-nums',
                  ocrInspectorTab === 'entities'
                    ? 'bg-white/22 text-white'
                    : 'bg-white/10 text-white/70'
                )}
              >
                {totalEntities}
              </span>
            </button>
            <button
              role="tab"
              aria-selected={ocrInspectorTab === 'text'}
              type="button"
              onClick={() => onChangeTab('text')}
              className={cn(
                'relative z-10 h-8 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer',
                ocrInspectorTab === 'text'
                  ? 'text-white font-semibold'
                  : 'text-white/70 hover:text-white'
              )}
            >
              <span>Văn bản</span>
              <span
                className={cn(
                  'px-1.5 py-0.5 leading-none rounded-full text-[10px] font-semibold tabular-nums',
                  ocrInspectorTab === 'text'
                    ? 'bg-white/22 text-white'
                    : 'bg-white/10 text-white/70'
                )}
              >
                {rawLines.length}
              </span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {ocrInspectorTab === 'entities' ? (
            totalEntities === 0 ? (
              <div className="py-10 px-4 text-center space-y-2.5">
                <div className="w-10 h-10 rounded-2xl bg-white/[0.07] text-white/60 flex items-center justify-center mx-auto">
                  <SFLink size={18} />
                </div>
                <p className="text-[12.5px] font-medium text-white/85">
                  Không tìm thấy Link, Email, SĐT hay thực thể nhanh trong ảnh
                </p>
                <p className="text-[11.5px] text-white/55">
                  Bạn có thể xem và chép từng dòng ở tab Văn bản.
                </p>
                <button
                  type="button"
                  onClick={() => onChangeTab('text')}
                  className="mt-1 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/16 text-[12px] font-medium text-white transition-colors cursor-pointer"
                >
                  Mở tab Văn bản ({rawLines.length} dòng)
                </button>
              </div>
            ) : (
              <>
                {/* Links Group */}
                {urlChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-white/95">
                        Liên kết
                        <span className="px-1.5 py-0.5 rounded-full bg-white/[0.11] text-[10.5px] font-semibold text-white/85 tabular-nums leading-none">
                          {urlChips.length}
                        </span>
                      </span>
                      {urlChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              urlChips.map((c) => c.value).join('\n'),
                              'group-url',
                              `Đã chép tất cả ${urlChips.length} liên kết!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-url' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] divide-y divide-white/[0.07] overflow-hidden">
                      {urlChips.map((chip) => {
                        const copyKey = `url-${chip.value}`;
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-[#0A84FF]/20 text-[#64D2FF] flex items-center justify-center shrink-0">
                              <SFLink size={13} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-[12.5px] font-medium text-white truncate">
                                {chip.label}
                              </div>
                              <div className="text-[10.5px] text-white/45 truncate">
                                {chip.value}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {sanitizeUrl(chip.value) && (
                                <a
                                  href={sanitizeUrl(chip.value)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="h-7 px-2.5 rounded-full bg-[#0A84FF]/20 hover:bg-[#0A84FF]/34 text-[#8AC4FF] text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-[transform,opacity,background-color,color] duration-popover ease-spring"
                                  title={`Mở ${chip.value}`}
                                >
                                  <span>Mở</span>
                                  <SFArrowUpRight size={10} />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép link ${chip.label}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring cursor-pointer"
                                title="Sao chép liên kết"
                                aria-label={`Sao chép liên kết ${chip.label}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Emails Group */}
                {emailChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-white/95">
                        Email
                        <span className="px-1.5 py-0.5 rounded-full bg-white/[0.11] text-[10.5px] font-semibold text-white/85 tabular-nums leading-none">
                          {emailChips.length}
                        </span>
                      </span>
                      {emailChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              emailChips.map((c) => c.value).join('\n'),
                              'group-email',
                              `Đã chép tất cả ${emailChips.length} email!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-email' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] divide-y divide-white/[0.07] overflow-hidden">
                      {emailChips.map((chip) => {
                        const copyKey = `email-${chip.value}`;
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-indigo-500/22 text-indigo-300 flex items-center justify-center shrink-0">
                              <SFEnvelope size={13} />
                            </span>
                            <div className="min-w-0 flex-1 text-[12.5px] font-medium text-white truncate">
                              {chip.label}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={`mailto:${encodeURIComponent(chip.value.trim())}`}
                                className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-semibold inline-flex items-center active:scale-95 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring"
                                title={`Gửi email tới ${chip.value}`}
                              >
                                Mail
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép email ${chip.value}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring cursor-pointer"
                                title="Sao chép email"
                                aria-label={`Sao chép email ${chip.value}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Phones Group */}
                {phoneChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-white/95">
                        Số điện thoại
                        <span className="px-1.5 py-0.5 rounded-full bg-white/[0.11] text-[10.5px] font-semibold text-white/85 tabular-nums leading-none">
                          {phoneChips.length}
                        </span>
                      </span>
                      {phoneChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              phoneChips.map((c) => c.value).join('\n'),
                              'group-phone',
                              `Đã chép tất cả ${phoneChips.length} SĐT!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-phone' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="rounded-[16px] bg-white/[0.06] divide-y divide-white/[0.07] overflow-hidden">
                      {phoneChips.map((chip) => {
                        const copyKey = `phone-${chip.value}`;
                        const zaloUrl = buildSafeZaloUrl(chip.value);
                        const normalizedDigits = zaloUrl.replace('https://zalo.me/', '');
                        const isVnMobile = Boolean(zaloUrl) && /^0(?:3|5|7|8|9)\d{8}$/.test(normalizedDigits);
                        return (
                          <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                            <span className="w-7 h-7 rounded-[9px] bg-emerald-500/22 text-emerald-300 flex items-center justify-center shrink-0">
                              <SFPhone size={13} />
                            </span>
                            <div className="min-w-0 flex-1 text-[12.5px] font-semibold tabular-nums text-white truncate">
                              {chip.label}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {isVnMobile && (
                                <a
                                  href={zaloUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="w-7 h-7 rounded-full bg-[#0068FF]/18 hover:bg-[#0068FF]/32 inline-flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,color] duration-popover ease-spring"
                                  title={`Mở Zalo ${chip.label}`}
                                  aria-label={`Mở Zalo ${chip.label}`}
                                >
                                  <ZaloLogo size={16} className="rounded-[4px]" />
                                </a>
                              )}
                              <a
                                href={`tel:${chip.value.replace(/[^\d+*#]/g, '')}`}
                                className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-semibold inline-flex items-center active:scale-95 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring"
                                title={`Gọi ${chip.label}`}
                              >
                                Gọi
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  void onCopySnippet(
                                    chip.value,
                                    copyKey,
                                    `Đã chép SĐT ${chip.label}!`
                                  )
                                }
                                className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring cursor-pointer"
                                title="Sao chép SĐT"
                                aria-label={`Sao chép SĐT ${chip.label}`}
                              >
                                {copiedOcrKey === copyKey ? (
                                  <SFCheckmark size={11.5} className="text-emerald-400" />
                                ) : (
                                  <SFSquareOnSquare size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Store Codes Group */}
                {storeChips.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-white/95">
                        Mã cửa hàng
                        <span className="px-1.5 py-0.5 rounded-full bg-white/[0.11] text-[10.5px] font-semibold text-white/85 tabular-nums leading-none">
                          {storeChips.length}
                        </span>
                      </span>
                      {storeChips.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            void onCopySnippet(
                              storeChips.map((c) => c.value).join(', '),
                              'group-store',
                              `Đã chép ${storeChips.length} mã cửa hàng!`
                            )
                          }
                          className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                        >
                          {copiedOcrKey === 'group-store' ? 'Đã chép' : 'Chép tất cả'}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {storeChips.map((chip) => {
                        const copyKey = `store-${chip.value}`;
                        return (
                          <button
                            key={copyKey}
                            type="button"
                            onClick={() =>
                              void onCopySnippet(
                                chip.value,
                                copyKey,
                                `Đã chép mã cửa hàng ${chip.value}!`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-[#0A84FF]/28 text-[12px] font-semibold text-white active:scale-95 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring cursor-pointer"
                          >
                            <SFBuilding2 size={11.5} className="text-[#64D2FF]" />
                            <span>{chip.value}</span>
                            {copiedOcrKey === copyKey && (
                              <SFCheckmark size={11} className="text-emerald-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Smart Pill Groups: PO/SKU, Money, Bank/Tax, Date */}
                {([
                  { key: 'posku', title: 'Mã PO / SKU', chips: poSkuChips, accent: 'text-[#64D2FF]' },
                  { key: 'money', title: 'Số tiền', chips: moneyChips, accent: 'text-amber-300' },
                  { key: 'bank', title: 'Ngân hàng / MST', chips: bankChips, accent: 'text-emerald-300' },
                  { key: 'date', title: 'Ngày / Thời hạn', chips: dateChips, accent: 'text-sky-300' },
                ] as const).map(({ key, title, chips, accent }) =>
                  chips.length > 0 ? (
                    <section key={key} className="space-y-1.5">
                      <div className="flex items-center justify-between px-1">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-white/95">
                          {title}
                          <span className="px-1.5 py-0.5 rounded-full bg-white/[0.11] text-[10.5px] font-semibold text-white/85 tabular-nums leading-none">
                            {chips.length}
                          </span>
                        </span>
                        {chips.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              void onCopySnippet(
                                chips.map((c) => c.value).join('\n'),
                                `group-${key}`,
                                `Đã chép tất cả ${chips.length} mục ${title.toLowerCase()}!`
                              )
                            }
                            className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                          >
                            {copiedOcrKey === `group-${key}` ? 'Đã chép' : 'Chép tất cả'}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {chips.map((chip) => {
                          const copyKey = `${key}-${chip.value}`;
                          return (
                            <button
                              key={copyKey}
                              type="button"
                              onClick={() =>
                                void onCopySnippet(
                                  chip.value,
                                  copyKey,
                                  `Đã chép ${chip.label}!`
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-[#0A84FF]/28 text-[12px] font-semibold tabular-nums text-white active:scale-95 transition-[transform,opacity,background-color,border-color,color] duration-popover ease-spring cursor-pointer"
                            >
                              <span className={accent}>{chip.label}</span>
                              {copiedOcrKey === copyKey && (
                                <SFCheckmark size={11} className="text-emerald-400" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ) : null
                )}
              </>
            )
          ) : (
            <div className="flex flex-col h-full space-y-2.5">
              {/* Search + View Mode Bar */}
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="relative flex-1">
                  <SFMagnifyingglass
                    size={12}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-white/45 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={ocrSearchQuery}
                    onChange={(e) => onChangeSearchQuery(e.target.value)}
                    placeholder="Lọc nhanh dòng chữ..."
                    className="w-full h-8 pl-8 pr-7 rounded-full bg-white/[0.07] text-[12px] text-white placeholder:text-white/40 apple-input-focus apple-input-on-dark"
                  />
                  {ocrSearchQuery && (
                    <button
                      type="button"
                      onClick={() => onChangeSearchQuery('')}
                      aria-label="Xóa từ khóa lọc"
                      className="absolute right-1.5 inset-y-0 my-auto w-5 h-5 rounded-full bg-white/12 hover:bg-white/22 text-white/75 hover:text-white flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer touch-manipulation"
                    >
                      <SFXmark size={9} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onToggleTextViewMode}
                  className={cn(
                    'h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-[transform,background-color,color] duration-popover ease-spring cursor-pointer touch-manipulation',
                    ocrTextViewMode === 'edit'
                      ? 'bg-[#0A84FF]/22 text-[#7CC4FF]'
                      : 'bg-white/[0.08] hover:bg-white/15 text-white/85 hover:text-white'
                  )}
                  title={
                    ocrTextViewMode === 'lines'
                      ? 'Chuyển sang khung chỉnh sửa văn bản'
                      : 'Chuyển sang danh sách chép từng dòng'
                  }
                >
                  {ocrTextViewMode === 'lines' ? (
                    <>
                      <SFTextAlignleft size={11.5} />
                      <span>Sửa</span>
                    </>
                  ) : (
                    <>
                      <SFListBulletRectangle size={11.5} />
                      <span>Theo dòng</span>
                    </>
                  )}
                </button>
              </div>

              {ocrTextViewMode === 'lines' ? (
                <div className="rounded-[16px] bg-white/[0.045] p-1.5 space-y-1">
                  {filteredLines.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-white/70">
                      Không có dòng nào khớp "{ocrSearchQuery}"
                    </div>
                  ) : (
                    filteredLines.map((line, idx) => {
                      const lineKey = `line-${idx}`;
                      const isCopied = copiedOcrKey === lineKey;
                      return (
                        <button
                          key={lineKey}
                          type="button"
                          onClick={() => void onCopySnippet(line, lineKey, 'Đã chép dòng chữ!')}
                          className={cn(
                            'w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-[11px] text-left active:scale-[0.985] transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer group/ocrline',
                            isCopied
                              ? 'bg-emerald-500/18'
                              : 'bg-transparent hover:bg-white/[0.08] active:bg-[#0A84FF]/18'
                          )}
                          title="Bấm để sao chép riêng dòng này"
                        >
                          <span className="text-[12.5px] leading-snug text-white/95 break-words flex-1">
                            {line}
                          </span>
                          <span
                            className={cn(
                              'w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-[transform,background-color,color] duration-hover',
                              isCopied
                                ? 'bg-emerald-500/24 text-emerald-300 scale-105'
                                : 'bg-white/[0.05] text-white/60 group-hover/ocrline:text-white group-hover/ocrline:bg-white/15'
                            )}
                          >
                            {isCopied ? (
                              <SFCheckmark size={11.5} />
                            ) : (
                              <SFSquareOnSquare size={11.5} />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <textarea
                  rows={10}
                  value={ocrDraftText}
                  onChange={(e) => onChangeDraftText(e.target.value)}
                  className="w-full flex-1 min-h-[220px] p-3 rounded-[16px] bg-black/35 text-[12.5px] leading-relaxed text-white/92 placeholder:text-white/40 apple-input-focus apple-input-on-dark resize-none font-normal"
                  placeholder="Nội dung nhận diện từ ảnh..."
                />
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions - Compact Apple Liquid Glass Pill Bar */}
        <div className="px-3 py-2.5 border-t border-white/[0.09] bg-black/20 grid grid-cols-3 gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void onCopyAllText()}
            disabled={!(ocrDraftText || liveTextStatus.fullText).trim()}
            className="disabled:opacity-40 disabled:cursor-not-allowed h-8 px-2 rounded-full bg-[#0A84FF] hover:bg-[#1a8dff] shadow-[0_2px_10px_rgba(10,132,255,0.35),inset_0_1px_0_rgba(255,255,255,0.22)] text-white text-[11.5px] font-semibold flex items-center justify-center gap-1 active:scale-95 transition-[transform,background-color] duration-popover ease-spring cursor-pointer touch-manipulation"
          >
            {liveTextCopied ? <SFCheckmark size={11.5} /> : <SFDocumentOnDocument size={11.5} />}
            <span>{liveTextCopied ? 'Đã chép' : 'Chép chữ'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onCopyTabularText()}
            disabled={!(ocrDraftText || liveTextStatus.fullText).trim()}
            className="disabled:opacity-40 disabled:cursor-not-allowed h-8 px-2 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-white/92 text-[11.5px] font-medium flex items-center justify-center gap-1 active:scale-95 transition-[transform,background-color] duration-popover ease-spring cursor-pointer touch-manipulation"
            title="Sao chép theo cột (Tab) để dán vào Excel / Sheets"
          >
            <SFListBulletRectangle size={11.5} className="text-white/70" />
            <span>Chép bảng</span>
          </button>

          <button
            type="button"
            onClick={onInsertIntoActiveNote}
            disabled={!(ocrDraftText || liveTextStatus.fullText).trim()}
            className="disabled:opacity-40 disabled:cursor-not-allowed h-8 px-2 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-white/92 text-[11.5px] font-medium flex items-center justify-center gap-1 active:scale-95 transition-[transform,background-color] duration-popover ease-spring cursor-pointer touch-manipulation"
            title="Chèn trực tiếp văn bản vào ghi chú hiện tại"
          >
            <SFPlus size={11.5} className="text-white/80" />
            <span>Chèn Note</span>
          </button>
        </div>
      </aside>
    );
  }
);
