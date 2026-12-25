import React from 'react';
import {
  SFMicrophoneFill,
  SFSparkles,
  SFArrowClockwise,
  SFStopFill,
} from '@/components/ui/AppleIcon';
import {
  VOICE_LANGUAGE_OPTIONS,
  type VoiceDictationEngine,
  type VoiceDictationLang,
} from '@/hooks/useVoiceDictation';
import { cn } from '@/lib/utils';

export interface QuickNoteVoiceBarProps {
  isListening: boolean;
  isTranscribingAi: boolean;
  interimText: string;
  lang: VoiceDictationLang;
  engine: VoiceDictationEngine;
  isSpeechApiSupported: boolean;
  onChangeLang: (lang: VoiceDictationLang) => void;
  onChangeEngine: (engine: VoiceDictationEngine) => void;
  onStop: () => void;
}

export const QuickNoteVoiceBar: React.FC<QuickNoteVoiceBarProps> = ({
  isListening,
  isTranscribingAi,
  interimText,
  lang,
  engine,
  isSpeechApiSupported,
  onChangeLang,
  onChangeEngine,
  onStop,
}) => {
  if (!isListening && !isTranscribingAi) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-2 rounded-[16px] bg-[#f5f5f7] dark:bg-[#242428] border border-black/[0.08] dark:border-white/[0.1] px-3 py-2 flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isTranscribingAi ? (
            <SFArrowClockwise size={13} className="animate-spin text-[#0071e3] dark:text-[#409cff] shrink-0" />
          ) : (
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
            </span>
          )}
          <span className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {isTranscribingAi
              ? 'Đang chuyển giọng nói bằng Gemini AI...'
              : engine === 'ai'
                ? 'Đang ghi âm (nhấn Dừng để chép AI)...'
                : 'Đang nghe...'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isTranscribingAi && isSpeechApiSupported && (
            <button
              type="button"
              onClick={() => onChangeEngine(engine === 'live' ? 'ai' : 'live')}
              className={cn(
                'h-6 px-2 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors duration-150 cursor-pointer',
                engine === 'ai'
                  ? 'bg-[#0071e3] text-white border-[#0071e3] dark:bg-[#0a84ff]'
                  : 'bg-white dark:bg-[#2c2c2e] text-[#48484a] dark:text-[#d1d1d6] border-black/[0.08] dark:border-white/[0.1]'
              )}
              title="Chuyển giữa nhận diện trực tiếp và chuyển giọng nói chuẩn xác bằng Gemini AI"
            >
              <SFSparkles size={10.5} />
              <span>{engine === 'ai' ? 'Chuẩn xác AI' : 'Trực tiếp'}</span>
            </button>
          )}

          {isListening && (
            <button
              type="button"
              onClick={onStop}
              className="h-6 px-2.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              aria-label="Dừng nhập giọng nói"
            >
              <SFStopFill size={9.5} />
              <span>Dừng</span>
            </button>
          )}
        </div>
      </div>

      {/* Language Selector Chips */}
      <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
        <SFMicrophoneFill size={11} className="text-[#6e6e73] dark:text-[#98989f] shrink-0 mr-0.5" />
        {VOICE_LANGUAGE_OPTIONS.map((opt) => (
          <button
            key={opt.code}
            type="button"
            disabled={isTranscribingAi}
            onClick={() => onChangeLang(opt.code)}
            className={cn(
              'h-6 px-2 rounded-full text-[10.5px] font-semibold shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-50',
              lang === opt.code
                ? 'bg-[#1d1d1f] text-white dark:bg-[#f5f5f7] dark:text-[#1d1d1f]'
                : 'bg-white dark:bg-[#2c2c2e] text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
            )}
            title={opt.label}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>

      {interimText && (
        <p className="text-[12px] text-[#48484a] dark:text-[#d1d1d6] italic leading-snug line-clamp-2">
          {interimText}
        </p>
      )}
    </div>
  );
};
