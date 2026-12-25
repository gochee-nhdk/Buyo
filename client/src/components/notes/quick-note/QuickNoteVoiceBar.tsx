import React, { useEffect, useRef, useState } from 'react';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFChevronDown,
  SFSparkles,
  SFStopFill,
} from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import {
  VOICE_LANGUAGE_OPTIONS,
  formatVoiceElapsed,
  type VoiceDictationEngine,
  type VoiceDictationLang,
} from '@/hooks/useVoiceDictation';
import { cn } from '@/lib/utils';

export interface QuickNoteVoiceBarProps {
  isListening: boolean;
  isTranscribingAi: boolean;
  interimText: string;
  audioLevel: number;
  elapsedSeconds: number;
  lang: VoiceDictationLang;
  engine: VoiceDictationEngine;
  isSpeechApiSupported: boolean;
  onChangeLang: (lang: VoiceDictationLang) => void;
  onChangeEngine: (engine: VoiceDictationEngine) => void;
  onStop: () => void;
}

const WAVE_WEIGHTS = [0.48, 0.82, 1.0, 0.78, 0.52] as const;

export const QuickNoteVoiceBar: React.FC<QuickNoteVoiceBarProps> = ({
  isListening,
  isTranscribingAi,
  interimText,
  audioLevel,
  elapsedSeconds,
  lang,
  engine,
  isSpeechApiSupported,
  onChangeLang,
  onChangeEngine,
  onStop,
}) => {
  const isVisible = isListening || isTranscribingAi;
  const { shouldRender, isExiting } = useAnimatedPresence(isVisible, 160);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const { shouldRender: shouldRenderLangMenu, isExiting: isLangMenuExiting } = useAnimatedPresence(
    langMenuOpen && isVisible,
    140
  );
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (langMenuRef.current && target && langMenuRef.current.contains(target)) return;
      setLangMenuOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLangMenuOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [langMenuOpen]);

  useEffect(() => {
    if (!isVisible && langMenuOpen) {
      setLangMenuOpen(false);
    }
  }, [isVisible, langMenuOpen]);

  if (!shouldRender) return null;

  const currentLangOption =
    VOICE_LANGUAGE_OPTIONS.find((opt) => opt.code === lang) || VOICE_LANGUAGE_OPTIONS[0];
  const clampedLevel = Math.min(1, Math.max(0.14, audioLevel));

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'mb-2 rounded-[18px] bg-white dark:bg-[#242426] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_6px_20px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] overflow-visible origin-bottom',
        isExiting ? 'apple-popover-exit' : 'apple-popover-enter'
      )}
    >
      {/* Single-Row Apple 2027 Voice HUD Capsule (Zero Mobile Layout Shift) */}
      <div className="min-h-[48px] px-3 py-1.5 flex items-center justify-between gap-2 flex-nowrap">
        {/* Left: Live 5-Bar GPU-Composited Waveform / AI Spinner + Status + Elapsed Timer */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {isTranscribingAi ? (
            <span className="w-6 h-6 rounded-full bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 flex items-center justify-center shrink-0">
              <SFArrowClockwise size={13} className="animate-spin text-[#0071e3] dark:text-[#2997ff]" />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="h-5 px-0.5 flex items-center gap-[2.5px] shrink-0"
            >
              {WAVE_WEIGHTS.map((weight, idx) => {
                const scaleY = Math.min(
                  1,
                  Math.max(0.2, clampedLevel * weight + (idx % 2 === 0 ? 0.06 : 0.12))
                );
                return (
                  <span
                    key={idx}
                    className="w-[3px] h-4 rounded-full bg-[#0071e3] dark:bg-[#2997ff] origin-center transition-transform duration-75 ease-out transform-gpu will-change-transform"
                    style={{ transform: `scaleY(${scaleY.toFixed(2)})` }}
                  />
                );
              })}
            </span>
          )}

          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {isTranscribingAi
                ? 'Đang chép bằng AI...'
                : engine === 'ai'
                ? 'Đang ghi âm AI'
                : 'Đang nghe'}
            </span>
            {!isTranscribingAi && (
              <span className="min-w-[38px] text-[11.5px] font-semibold tabular-nums text-[#6e6e73] dark:text-[#a1a1a6] shrink-0">
                {formatVoiceElapsed(elapsedSeconds)}
              </span>
            )}
          </div>
        </div>

        {/* Right: Language Pill Dropdown + Engine Toggle + Apple Red Stop Pill */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Compact Language Dropdown Pill */}
          <div ref={langMenuRef} className="relative">
            <button
              type="button"
              disabled={isTranscribingAi}
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              title={`Ngôn ngữ nhận diện: ${currentLangOption.label}`}
              className="h-9 sm:h-8 px-2.5 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#eaeaee] dark:hover:bg-[#363639] border border-black/[0.06] dark:border-white/[0.1] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] inline-flex items-center gap-1 active:scale-95 transition-[background-color,transform] duration-micro ease-spring cursor-pointer disabled:opacity-50 touch-manipulation"
            >
              <span>{currentLangOption.shortLabel}</span>
              <SFChevronDown
                size={9.5}
                className={cn(
                  'text-[#6e6e73] dark:text-[#a1a1a6] transition-transform duration-micro ease-spring',
                  langMenuOpen && 'rotate-180'
                )}
              />
            </button>

            {shouldRenderLangMenu && (
              <div
                role="listbox"
                aria-label="Chọn ngôn ngữ nhập giọng nói"
                className={cn(
                  'absolute right-0 bottom-full mb-2 w-[188px] rounded-[16px] bg-white dark:bg-[#242426] border border-black/[0.08] dark:border-white/[0.12] shadow-fm-modal p-1.5 z-50 origin-bottom-right',
                  isLangMenuExiting ? 'apple-popover-exit' : 'apple-popover-enter'
                )}
              >
                {VOICE_LANGUAGE_OPTIONS.map((opt) => {
                  const selected = opt.code === lang;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChangeLang(opt.code);
                        setLangMenuOpen(false);
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-[12.5px] transition-colors duration-micro cursor-pointer text-left',
                        selected
                          ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64d2ff] font-semibold'
                          : 'text-[#1d1d1f] dark:text-[#f5f5f7] font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                      )}
                    >
                      <span className="truncate">{opt.label}</span>
                      {selected && <SFCheckmark size={11} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Engine Toggle Pill */}
          {!isTranscribingAi && isSpeechApiSupported && (
            <button
              type="button"
              onClick={() => onChangeEngine(engine === 'live' ? 'ai' : 'live')}
              className={cn(
                'h-9 sm:h-8 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 border active:scale-95 transition-[background-color,color,border-color,transform] duration-micro ease-spring cursor-pointer touch-manipulation',
                engine === 'ai'
                  ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white border-transparent'
                  : 'bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.06] dark:border-white/[0.1] hover:bg-[#eaeaee] dark:hover:bg-[#363639]'
              )}
              title="Chuyển giữa nhận diện Tức thì và AI Chuẩn (Groq / OpenAI / Gemini)"
            >
              <SFSparkles size={11} />
              <span>{engine === 'ai' ? 'AI Chuẩn' : 'Tức thì'}</span>
            </button>
          )}

          {/* Apple System Red Stop Pill */}
          {isListening && (
            <button
              type="button"
              onClick={onStop}
              className="h-9 sm:h-8 px-3.5 rounded-full bg-[#ff3b30] hover:bg-[#e5352b] dark:bg-[#ff453a] dark:hover:bg-[#ff5a52] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-micro ease-spring cursor-pointer touch-manipulation"
              aria-label="Dừng nhập giọng nói"
            >
              <SFStopFill size={9.5} />
              <span>Dừng</span>
            </button>
          )}
        </div>
      </div>

      {/* Hairline-Separated Live Interim Transcript Preview */}
      {interimText && (
        <div className="px-3.5 py-2 border-t border-black/[0.06] dark:border-white/[0.08]">
          <p className="text-[12.5px] text-[#48484a] dark:text-[#d1d1d6] italic leading-snug line-clamp-2">
            {interimText}
          </p>
        </div>
      )}
    </div>
  );
};
