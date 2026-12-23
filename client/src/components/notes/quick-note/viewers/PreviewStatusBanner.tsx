import React from 'react';
import { SFArrowDownToLine } from '@/components/ui/AppleIcon';

const IconShieldCheck = ({ className = 'w-3 h-3' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

const IconShieldAlert = ({ className = 'w-3 h-3' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M12 8v4" />
    <path d="M12 16h.01" />
  </svg>
);

const IconAlertTriangle = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);

const IconInfo = ({ className = 'w-3.5 h-3.5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
);

const IconLock = ({ className = 'w-6 h-6' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);
import {
  FIDELITY_LABELS_VI,
  type FidelityLevel,
  type OfficePreviewErrorPayload,
  type PreviewDiagnostic,
} from '../../../../services/officePreview/types';

interface FidelityBadgeProps {
  fidelity: FidelityLevel;
  hasMacros?: boolean;
  parseTimeMs?: number;
}

export const PreviewFidelityBadge: React.FC<FidelityBadgeProps> = React.memo(
  ({ fidelity, hasMacros, parseTimeMs }) => {
    const info = FIDELITY_LABELS_VI[fidelity];
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          title={info.description}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#E8F2FF] text-[#0055CC] dark:bg-[#1B2B44] dark:text-[#66B2FF] border border-[#C6DFFF] dark:border-[#2A4266]"
        >
          <IconShieldCheck className="w-3 h-3 shrink-0" />
          {info.shortLabel}
          {typeof parseTimeMs === 'number' && parseTimeMs > 0 ? (
            <span className="opacity-70 tabular-nums">· {parseTimeMs}ms</span>
          ) : null}
        </span>

        {hasMacros ? (
          <span
            title="Chế độ chỉ đọc của Buyo tuyệt đối không chạy Macro VBA"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#FFF4E5] text-[#B45309] dark:bg-[#3A2812] dark:text-[#FBBF24] border border-[#FDE68A] dark:border-[#6B4616]"
          >
            <IconShieldAlert className="w-3 h-3 shrink-0" />
            Macro đã vô hiệu hóa
          </span>
        ) : null}
      </div>
    );
  }
);

PreviewFidelityBadge.displayName = 'PreviewFidelityBadge';

interface DiagnosticsStripProps {
  diagnostics: PreviewDiagnostic[];
}

export const PreviewDiagnosticsStrip: React.FC<DiagnosticsStripProps> = React.memo(
  ({ diagnostics }) => {
    if (!diagnostics || diagnostics.length === 0) return null;
    return (
      <div className="flex flex-col gap-1 px-4 py-2 bg-[#F8FAFC] dark:bg-[#1A1C22] border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
        {diagnostics.map((item, idx) => {
          const isWarn = item.severity === 'warning' || item.severity === 'error';
          return (
            <div
              key={`${item.code}-${idx}`}
              className={`flex items-start gap-2 text-[12px] leading-snug ${
                isWarn
                  ? 'text-[#B45309] dark:text-[#FBBF24]'
                  : 'text-[#475569] dark:text-[#94A3B8]'
              }`}
            >
              {isWarn ? (
                <IconAlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              ) : (
                <IconInfo className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              )}
              <span>{item.message}</span>
            </div>
          );
        })}
      </div>
    );
  }
);

PreviewDiagnosticsStrip.displayName = 'PreviewDiagnosticsStrip';

interface OfficeErrorViewProps {
  error: OfficePreviewErrorPayload;
  onDownload: () => void;
}

export const OfficePreviewErrorView: React.FC<OfficeErrorViewProps> = React.memo(
  ({ error, onDownload }) => {
    const isEncrypted = error.errorCode === 'ENCRYPTED_PASSWORD_PROTECTED';
    const isSecurity = error.errorCode.startsWith('SECURITY_BLOCKED');

    return (
      <div className="w-full h-full flex items-center justify-center p-6 bg-[#F3F4F6] dark:bg-[#121317]">
        <div className="w-full max-w-[460px] rounded-[20px] bg-white dark:bg-[#1C1D22] border border-black/[0.08] dark:border-white/[0.1] p-6 text-center shadow-[0_8px_28px_rgba(0,0,0,0.08)]">
          <div
            className={`w-12 h-12 rounded-2xl mx-auto mb-4 flex items-center justify-center ${
              isSecurity
                ? 'bg-[#FEE2E2] text-[#DC2626] dark:bg-[#3A1919] dark:text-[#F87171]'
                : isEncrypted
                  ? 'bg-[#FEF3C7] text-[#D97706] dark:bg-[#3A2B12] dark:text-[#FBBF24]'
                  : 'bg-[#EFF6FF] text-[#2563EB] dark:bg-[#1B2B44] dark:text-[#60A5FA]'
            }`}
          >
            {isEncrypted ? (
              <IconLock className="w-6 h-6" />
            ) : isSecurity ? (
              <IconShieldAlert className="w-6 h-6" />
            ) : (
              <IconAlertTriangle className="w-6 h-6" />
            )}
          </div>

          <h4 className="text-[16px] font-semibold text-[#111827] dark:text-[#F9FAFB] mb-2">
            {error.title}
          </h4>
          <p className="text-[13px] text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed mb-2">
            {error.message}
          </p>
          <p className="text-[12px] text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed mb-5">
            {error.suggestion}
          </p>

          {error.canDownloadOriginal ? (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-[#007AFF] hover:bg-[#0066D6] text-white text-[13px] font-semibold transition-colors cursor-pointer"
            >
              <SFArrowDownToLine size={14} />
              Tải tệp gốc về máy
            </button>
          ) : null}
        </div>
      </div>
    );
  }
);

OfficePreviewErrorView.displayName = 'OfficePreviewErrorView';
