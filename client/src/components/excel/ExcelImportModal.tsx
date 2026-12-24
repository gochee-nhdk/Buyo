import React, { useState, useRef } from 'react';
import {
  SFArrowUpDocument,
  SFTablecells,
  SFCheckmarkCircleFill,
  SFSquareStack3dUp,
  SFArrowClockwise,
  SFDocument,
} from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';
import { ImportPreviewResult, DuplicateStrategy, ExcelTargetDataset } from '@/types/workspace';
import toast from 'react-hot-toast';

interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const [step, setStep] = useState<'upload' | 'preview' | 'importing'>('upload');
  const [previewData, setPreviewData] = useState<ImportPreviewResult | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateStrategy>('update');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const duplicateTrackRef = useRef<HTMLDivElement>(null);
  const duplicatePillRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(
    duplicateTrackRef,
    duplicatePillRef,
    step === 'preview' ? duplicateStrategy : '',
    {
      ...motionTokens.spring,
      allowDeformation: true,
      orientation: 'horizontal',
    }
  );

  const handleReset = () => {
    setStep('upload');
    setPreviewData(null);
    setSelectedFile(null);
    setLoading(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    if (loading) return;
    handleReset();
    onClose();
  };

  const processFile = async (file: File) => {
    const validExts = ['.xlsx', '.xls', '.csv'];
    const hasValidExt = validExts.some((ext) => file.name.toLowerCase().endsWith(ext));
    if (!hasValidExt) {
      toast.error('Vui lòng chọn file định dạng .xlsx, .xls hoặc .csv');
      return;
    }

    try {
      setLoading(true);
      setSelectedFile(file);
      const { excelService } = await import('@/services/excelService');
      const preview = await excelService.generateImportPreview(file);
      setPreviewData(preview);
      setStep('preview');
    } catch (err: any) {
      console.error('Error reading excel file:', err);
      toast.error(`Không thể đọc file: ${err.message || 'File không đúng định dạng Excel'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  // Change target dataset for a sheet and dynamically re-analyze all rows
  const handleSheetMappingChange = async (sheetIndex: number, newDataset: ExcelTargetDataset) => {
    if (!previewData || !selectedFile) return;

    try {
      const sheetName = previewData.sheets[sheetIndex].sheetName;
      const { excelService } = await import('@/services/excelService');
      const updatedSheet = await excelService.reanalyzeSheet(selectedFile, sheetName, newDataset);

      const updatedSheets = [...previewData.sheets];
      updatedSheets[sheetIndex] = updatedSheet;

      setPreviewData({
        ...previewData,
        sheets: updatedSheets,
      });
    } catch (err: any) {
      console.error('Lỗi khi phân tích lại sheet:', err);
      toast.error('Không thể cập nhật phân tích sheet này');
    }
  };

  const handleConfirmImport = async () => {
    if (!previewData) return;

    try {
      setStep('importing');
      setLoading(true);

      const { excelService } = await import('@/services/excelService');
      const result = await excelService.executeImport(previewData.sheets, duplicateStrategy);

      const totalImported =
        result.importedLinks +
        result.importedAccounts +
        result.importedStores +
        result.importedNotes +
        result.importedTodos;

      toast.success(
        `Import thành công! Đã nạp ${totalImported} bản ghi (${result.importedLinks} links, ${result.importedAccounts} tài khoản, ${result.importedStores} cửa hàng, ${result.importedNotes} ghi chú, ${result.importedTodos} việc cần làm).`
      );

      onSuccess();
      handleClose();
    } catch (err: any) {
      console.error('Import error:', err);
      toast.error(`Lỗi khi import: ${err.message || 'Không thể ghi vào cơ sở dữ liệu'}`);
      setStep('preview');
    } finally {
      setLoading(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const activeSheetsCount = previewData
    ? previewData.sheets.filter((s) => s.targetDataset !== 'IGNORE').length
    : 0;

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      closeOnEsc={!loading}
      closeOnBackdropClick={!loading}
      zIndex={10010}
      title="Import Dữ Liệu Excel"
      overlayClassName="p-3 sm:p-5"
      contentClassName="relative bg-[#f5f5f7] dark:bg-[#1c1c1e] rounded-[24px] max-w-[680px] w-full shadow-fm-modal border border-black/[0.08] dark:border-white/[0.12] flex flex-col max-h-[90dvh] overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 sm:px-6 pt-5 pb-4 bg-white dark:bg-[#1c1c1e] border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 bg-[#0071e3]/12 text-[#0071e3] dark:bg-[#0a84ff]/18 dark:text-[#409cff] rounded-[11px] flex items-center justify-center shrink-0">
            <SFTablecells size={19} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.02em] leading-snug">
              Import Dữ Liệu Excel
            </h2>
            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f] truncate">
              Tự động nhận diện các sheet LINK, ACCOUNT, DS CH, Ghi chú và Việc cần làm
            </p>
          </div>
        </div>
        <CloseButton onClick={handleClose} size="md" />
      </div>

      {/* Content Body */}
      <div className="px-5 sm:px-6 py-5 overflow-y-auto flex-1 space-y-5 bg-[#f5f5f7] dark:bg-[#161618]">
        {step === 'upload' && (
          <div
            role="button"
            tabIndex={0}
            aria-label="Kéo thả hoặc nhấn để chọn tệp Excel"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`apple-draft-card-enter cursor-pointer rounded-[18px] px-6 py-10 text-center border border-dashed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] transition-[transform,border-color,background-color] duration-200 ease-spring ${
              dragActive
                ? 'border-[#0071e3] dark:border-[#0a84ff] bg-[#0071e3]/[0.07] dark:bg-[#0a84ff]/[0.1] scale-[0.99]'
                : 'border-black/[0.15] dark:border-white/[0.16] bg-white dark:bg-[#1f1f22] hover:border-[#0071e3]/60 dark:hover:border-[#0a84ff]/60'
            }`}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx, .xls, .csv"
              className="hidden"
              onChange={handleFileChange}
            />

            <div className="w-12 h-12 mx-auto mb-4 rounded-[14px] bg-[#0071e3]/10 dark:bg-[#0a84ff]/15 text-[#0071e3] dark:text-[#409cff] flex items-center justify-center">
              <SFArrowUpDocument size={25} />
            </div>

            <h4 className="text-[15px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7]">
              Kéo thả tệp Excel vào đây
            </h4>
            <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] mt-1.5 max-w-xs mx-auto leading-relaxed text-balance">
              Hoặc bấm để chọn tệp{' '}
              <span className="font-medium text-[#1d1d1f] dark:text-[#e5e5ea]">.xlsx</span>,{' '}
              <span className="font-medium text-[#1d1d1f] dark:text-[#e5e5ea]">.xls</span>,{' '}
              <span className="font-medium text-[#1d1d1f] dark:text-[#e5e5ea]">.csv</span> từ thiết bị của{'\u00A0'}bạn
            </p>

            <div className="mt-5" onClick={(e) => e.stopPropagation()}>
              <Button
                type="button"
                variant="glassProminent"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                loading={loading}
              >
                Chọn file từ thiết bị
              </Button>
            </div>

            <div className="mt-7 pt-4 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[12px] text-[#86868b] dark:text-[#8e8e93]">
              <span>Kiểm tra trùng lặp</span>
              <span className="text-black/15 dark:text-white/20" aria-hidden="true">•</span>
              <span>Xem trước trước khi lưu</span>
              <span className="text-black/15 dark:text-white/20" aria-hidden="true">•</span>
              <span>Lưu cục bộ an toàn</span>
            </div>
          </div>
        )}

        {step === 'preview' && previewData && (
          <div className="space-y-4 apple-draft-card-enter">
            {/* File Info Bar */}
            <div className="px-3.5 py-2.5 rounded-[14px] bg-white dark:bg-[#1f1f22] border border-black/[0.06] dark:border-white/[0.09] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-[8px] bg-[#1a7f47]/12 dark:bg-[#30d158]/16 text-[#1a7f47] dark:text-[#30d158] flex items-center justify-center shrink-0">
                  <SFDocument size={14} />
                </div>
                <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                  {previewData.fileName}
                </span>
                <span className="text-[12px] text-[#86868b] dark:text-[#8e8e93] tabular-nums shrink-0">
                  {formatFileSize(previewData.fileSize)}
                </span>
              </div>
              <span className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#98989f] bg-black/[0.04] dark:bg-white/[0.08] px-2.5 py-0.5 rounded-full tabular-nums shrink-0">
                {previewData.sheets.length} sheet
              </span>
            </div>

            {/* Sheets Breakdown Inset Grouped List */}
            <div className="space-y-1.5">
              <div className="px-1 flex items-center justify-between">
                <h4 className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Ánh xạ dữ liệu theo sheet
                </h4>
                <span className="text-[11.5px] text-[#86868b] dark:text-[#8e8e93] tabular-nums">
                  {activeSheetsCount}/{previewData.sheets.length} được import
                </span>
              </div>

              <div className="rounded-[16px] bg-white dark:bg-[#1f1f22] border border-black/[0.06] dark:border-white/[0.09] divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                {previewData.sheets.map((sheet, idx) => {
                  const isIgnored = sheet.targetDataset === 'IGNORE';
                  return (
                    <div
                      key={idx}
                      className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-opacity ${
                        isIgnored ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <SFSquareStack3dUp size={15} className="text-[#86868b] dark:text-[#8e8e93] shrink-0" />
                        <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate min-w-[92px] sm:min-w-[116px]">
                          {sheet.sheetName}
                        </span>
                        <AppleListbox
                          compact
                          value={sheet.targetDataset}
                          onChange={(val) =>
                            handleSheetMappingChange(idx, val as ExcelTargetDataset)
                          }
                          triggerClassName="rounded-[9px] text-[12px] py-1 px-2.5 min-w-[178px]"
                          options={[
                            { value: 'LINK', label: 'LINK (Liên kết)' },
                            { value: 'ACCOUNT', label: 'ACCOUNT (Tài khoản)' },
                            { value: 'STORE', label: 'DS CH (Cửa hàng)' },
                            { value: 'NOTE', label: 'GHI CHÚ (Notes)' },
                            { value: 'TODO', label: 'VIỆC CẦN LÀM (To-Do)' },
                            { value: 'IGNORE', label: 'Bỏ qua (Không import)' },
                          ]}
                        />
                      </div>

                      {/* Row counts status */}
                      <div className="flex items-center gap-1.5 text-[11.5px] shrink-0 tabular-nums pl-6 sm:pl-0">
                        <span className="text-[#86868b] dark:text-[#8e8e93] font-medium px-1.5">
                          {sheet.totalRows} dòng
                        </span>
                        {isIgnored ? (
                          <span className="px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[#86868b] dark:text-[#98989f] font-medium">
                            Bỏ qua
                          </span>
                        ) : (
                          <>
                            <span className="px-2 py-0.5 rounded-full bg-[#34c759]/12 dark:bg-[#30d158]/16 text-[#1a7f37] dark:text-[#30d158] font-medium">
                              {sheet.validCount} hợp lệ
                            </span>
                            {sheet.duplicateCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#ff9f0a]/14 text-[#b25000] dark:text-[#ff9f0a] font-medium">
                                {sheet.duplicateCount} trùng
                              </span>
                            )}
                            {sheet.invalidCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#ff3b30]/12 dark:bg-[#ff453a]/16 text-[#d70015] dark:text-[#ff6961] font-medium">
                                {sheet.invalidCount} lỗi
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Duplicate Strategy Segmented Control */}
            <div className="space-y-1.5">
              <div className="px-1 text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Khi phát hiện bản ghi trùng lặp
              </div>
              <div
                ref={duplicateTrackRef}
                role="tablist"
                aria-label="Xử lý khi phát hiện bản ghi trùng lặp"
                className="relative p-1 rounded-[12px] bg-black/[0.05] dark:bg-[#161618] border border-black/[0.05] dark:border-white/[0.1] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)] grid grid-cols-3 gap-1 select-none"
              >
                <div
                  ref={duplicatePillRef}
                  data-layout-id="excel-duplicate-strategy-pill"
                  aria-hidden="true"
                  className="absolute inset-y-1 left-0 rounded-[9px] pointer-events-none z-0 bg-white dark:bg-[#48484c] shadow-[0_1px_4px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_6px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] border border-black/[0.04] dark:border-white/[0.22] origin-center transform-gpu opacity-0 transition-opacity duration-150"
                />
                {(
                  [
                    { id: 'update', label: 'Cập nhật bản cũ' },
                    { id: 'skip', label: 'Bỏ qua (Giữ cũ)' },
                    { id: 'duplicate', label: 'Tạo bản ghi mới' },
                  ] as const
                ).map((opt) => {
                  const active = duplicateStrategy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-tab-id={opt.id}
                      onClick={() => setDuplicateStrategy(opt.id)}
                      className={`relative z-10 px-2 sm:px-3 py-1.5 rounded-[9px] text-[11.5px] sm:text-[12.5px] leading-tight whitespace-nowrap cursor-pointer transition-[color,transform] duration-180 ease-spring active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 ${
                        active
                          ? 'text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold'
                          : 'text-[#6e6e73] dark:text-[#aeaeb2] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7] font-medium'
                      }`}
                    >
                      <span className="inline-grid">
                        <span aria-hidden="true" className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none">
                          {opt.label}
                        </span>
                        <span className="col-start-1 row-start-1">{opt.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {step === 'importing' && (
          <div className="py-12 text-center space-y-3 apple-draft-card-enter">
            <SFArrowClockwise size={30} className="text-[#0071e3] dark:text-[#409cff] animate-spin mx-auto" />
            <h4 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Đang nạp dữ liệu vào IndexedDB...
            </h4>
            <p className="text-[13px] text-[#6e6e73] dark:text-[#98989f]">
              Dữ liệu được lưu an toàn ngay trên thiết bị của bạn.
            </p>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="px-5 sm:px-6 py-3.5 bg-white dark:bg-[#1c1c1e] border-t border-black/[0.06] dark:border-white/[0.08] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
        {step === 'preview' ? (
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={handleReset}
            disabled={loading}
            className="w-full sm:w-auto"
          >
            Chọn file khác
          </Button>
        ) : (
          <span className="text-[12px] text-[#86868b] dark:text-[#8e8e93]">
            Hoặc thêm thủ công trực tiếp trên từng trang.
          </span>
        )}

        <div className="flex items-center justify-end gap-2 w-full sm:w-auto">
          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={handleClose}
            disabled={loading}
            className="flex-1 sm:flex-initial"
          >
            Hủy
          </Button>

          {step === 'preview' && (
            <Button
              type="button"
              variant="glassProminent"
              size="sm"
              onClick={handleConfirmImport}
              loading={loading}
              disabled={activeSheetsCount === 0}
              icon={<SFCheckmarkCircleFill size={15} />}
              className="flex-1 sm:flex-initial"
            >
              Import dữ liệu
            </Button>
          )}
        </div>
      </div>
    </AppleLiquidDialog>
  );
};
