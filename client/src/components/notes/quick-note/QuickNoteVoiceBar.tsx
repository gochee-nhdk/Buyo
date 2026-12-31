import React, { useEffect, useRef, useState } from 'react';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFChevronDown,
  SFSparkles,
  SFStopFill,
  SFMicrophoneFill,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import {
  VOICE_LANGUAGE_OPTIONS,
  formatVoiceElapsed,
  type VoiceDictationEngine,
  type VoiceDictationLang,
} from '@/hooks/useVoiceDictation';
import { cn } from '@/lib/utils';
import { motionTokens } from '@/lib/motion';

export interface QuickNoteVoiceBarProps {
  isListening: boolean;
  isStarting: boolean;
  isStopping: boolean;
  isOpen: boolean;
  errorMessage: string | null;
  hasRetryAudio: boolean;
  onRetryAudio: () => void;
  onDiscardRetryAudio: () => void;
  onStart: () => void;
  onCancel: () => void;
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
  isStarting,
  isStopping,
  isOpen,
  errorMessage,
  hasRetryAudio,
  onRetryAudio,
  onDiscardRetryAudio,
  onStart,
  onCancel,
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
  const isVisible = isOpen || isListening || isStarting || isStopping || isTranscribingAi;
  const busy = isStarting || isListening || isStopping || isTranscribingAi;
  const settingsDisabled = busy || hasRetryAudio;
  const statusText = isStarting ? 'Đang mở micro…' : isStopping ? 'Đang hoàn tất…' :
    isTranscribingAi ? 'Đang chép bằng AI…' : isListening ?
      (engine === 'ai' ? 'Đang ghi âm AI' : 'Đang nghe') : hasRetryAudio ? 'Bản ghi đang chờ thử lại' : 'Nhập giọng nói';
  const { shouldRender, isExiting } = useAnimatedPresence(isVisible, motionTokens.duration.exit);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const { shouldRender: shouldRenderLangMenu, isExiting: isLangMenuExiting } = useAnimatedPresence(
    langMenuOpen && isVisible,
    motionTokens.duration.exit
  );
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const langButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (langMenuOpen && !settingsDisabled) {
      langMenuRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus();
    }
  }, [langMenuOpen, settingsDisabled]);

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (langMenuRef.current && target && langMenuRef.current.contains(target)) return;
      setLangMenuOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLangMenuOpen(false);
        langButtonRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [langMenuOpen]);

  useEffect(() => {
    if ((!isVisible || settingsDisabled) && langMenuOpen) {
      setLangMenuOpen(false);
    }
  }, [isVisible, settingsDisabled, langMenuOpen]);

  if (!shouldRender) return null;

  const currentLangOption =
    VOICE_LANGUAGE_OPTIONS.find((opt) => opt.code === lang) || VOICE_LANGUAGE_OPTIONS[0];
  const clampedLevel = Math.min(1, Math.max(0.14, audioLevel));

  return (
    <div
      role="region"
      aria-label="Nhập giọng nói ghi chú"
      inert={isExiting}
      aria-hidden={isExiting}
      className={cn(
        'relative shrink-0 min-w-0 mb-2 rounded-[18px] bg-white dark:bg-[#242426] shadow-[0_6px_20px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] overflow-visible origin-bottom',
        isExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
      )}
    >
      {/* Responsive Apple Voice HUD Capsule */}
      <div className="min-h-[48px] px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        {/* Left: Live 5-Bar GPU-Composited Waveform / AI Spinner + Status + Elapsed Timer */}
        <div className="flex items-center gap-2 min-w-0 flex-1 basis-[120px]">
          {isStarting || isStopping || isTranscribingAi ? (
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
                  Math.max(0.15, isListening ? clampedLevel * weight + (idx % 2 === 0 ? 0.06 : 0.12) : 0.15)
                );
                return (
                  <span
                    key={idx}
                    className="w-[3px] h-4 rounded-full bg-[#0071e3] dark:bg-[#2997ff] origin-center transition-transform duration-press ease-out transform-gpu will-change-transform"
                    style={{ transform: `scaleY(${scaleY.toFixed(2)})` }}
                  />
                );
              })}
            </span>
          )}

          <div className="flex items-center gap-1.5 min-w-0">
            <span role="status" aria-live="polite" className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate" title={statusText}>
              {statusText}
            </span>
            {(isListening || isStopping) && (
              <span className="min-w-[38px] text-[11.5px] font-semibold tabular-nums text-[#6e6e73] dark:text-[#a1a1a6] shrink-0">
                {formatVoiceElapsed(elapsedSeconds)}
              </span>
            )}
          </div>
        </div>

        {/* Right: Language Pill Dropdown + Engine Toggle + Apple Red Stop Pill */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0 max-w-full">
          {/* Compact Language Dropdown Pill */}
          <div ref={langMenuRef} className="relative">
            <button
              type="button"
              ref={langButtonRef}
              disabled={settingsDisabled}
              aria-label={`Ngôn ngữ: ${currentLangOption.label}`}
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              title={hasRetryAudio ? "Xử lý bản ghi cũ trước khi đổi ngôn ngữ" : busy ? "Dừng trước khi đổi ngôn ngữ" : `Ngôn ngữ nhận diện: ${currentLangOption.label}`}
              className="h-9 sm:h-8 px-2.5 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] hover:bg-[#eaeaee] dark:hover:bg-[#363639] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] inline-flex items-center gap-1 active:scale-95 transition-[background-color,transform] duration-micro ease-spring cursor-pointer disabled:opacity-50 touch-manipulation"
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
                inert={isLangMenuExiting}
                onKeyDown={(event) => {
                  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
                  const index = options.indexOf(document.activeElement as HTMLElement);
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 :
                    (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
                  options[next]?.focus();
                }}
                className={cn(
                  'absolute right-0 bottom-full mb-2 w-[188px] max-w-[calc(100vw-24px)] max-h-[min(250px,45dvh)] overflow-y-auto rounded-[16px] bg-white dark:bg-[#242426] shadow-fm-modal p-1.5 z-50 origin-bottom-right',
                  isLangMenuExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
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
                        langButtonRef.current?.focus();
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
          {isSpeechApiSupported && (
            <button
              type="button"
              disabled={settingsDisabled}
              aria-label={`Chế độ: ${engine === 'ai' ? 'AI Chuẩn' : 'Tức thì'}`}
              onClick={() => onChangeEngine(engine === 'live' ? 'ai' : 'live')}
              className={cn(
                'h-9 sm:h-8 px-2.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-[background-color,color,border-color,transform] duration-micro ease-spring cursor-pointer touch-manipulation disabled:opacity-60',
                engine === 'ai'
                  ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white border-transparent'
                  : 'bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.06] dark:border-white/[0.1] hover:bg-[#eaeaee] dark:hover:bg-[#363639]'
              )}
              aria-pressed={engine === 'ai'}
              title={hasRetryAudio ? "Bỏ bản ghi cũ trước khi đổi chế độ" : busy ? "Dừng trước khi đổi chế độ" : "Chuyển giữa Tức thì và AI Chuẩn (Groq / OpenAI / Gemini)"}
            >
              <SFSparkles size={11} />
              <span>{engine === 'ai' ? 'AI Chuẩn' : 'Tức thì'}</span>
            </button>
          )}

          {isListening ? (
            <button type="button" onClick={onStop} aria-label="Dừng nhập giọng nói"
              className="h-9 sm:h-8 px-3 rounded-full bg-[#ff3b30] hover:bg-[#e5352b] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-micro ease-spring">
              <SFStopFill size={9.5} /><span>Dừng</span>
            </button>
          ) : !busy && !hasRetryAudio ? (
            <button type="button" onClick={onStart} aria-label="Bắt đầu nhập giọng nói"
              className="h-9 sm:h-8 px-3 rounded-full bg-[#0071e3] hover:bg-[#0065cc] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-micro ease-spring">
              <SFMicrophoneFill size={13} /><span>Bắt đầu</span>
            </button>
          ) : null}
          <button type="button" onClick={onCancel} aria-label={busy ? "Hủy nhập giọng nói" : "Đóng thanh nhập giọng nói"}
            className="h-9 w-9 sm:h-8 sm:w-8 shrink-0 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] inline-flex items-center justify-center text-[#636366] dark:text-white hover:bg-black/10 active:scale-95 transition-[transform,background-color] duration-micro ease-spring">
            <SFXmark size={12} />
          </button>
        </div>
      </div>

      {errorMessage && !busy && <p role="alert" className="px-3.5 pb-2 text-[12px] text-rose-700 dark:text-rose-300 break-words">{errorMessage}</p>}
      {hasRetryAudio && !busy && (
        <div className="flex flex-wrap items-center gap-2 px-3.5 pb-2.5">
          <button type="button" onClick={onRetryAudio}
            className="h-8 px-3 rounded-full bg-[#0071e3] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-micro ease-spring">
            <SFArrowClockwise size={12} /><span>Thử lại bản ghi</span>
          </button>
          <button type="button" onClick={onDiscardRetryAudio}
            className="h-8 px-3 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#636366] dark:text-white text-[12px] font-semibold hover:bg-black/10">
            Bỏ bản ghi
          </button>
          <span className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">Giữ tạm 5 phút; không tự gửi lại.</span>
        </div>
      )}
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
