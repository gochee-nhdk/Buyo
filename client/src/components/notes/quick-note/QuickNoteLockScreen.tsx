import React from 'react';
import { SFLock } from 'sf-symbols-lib';
import { cn } from '@/lib/utils';

export interface QuickNoteLockScreenProps {
  unlockPasscode: string;
  unlockError: string;
  unlockShake: boolean;
  onPasscodeChange: (value: string) => void;
}

export const QuickNoteLockScreen: React.FC<QuickNoteLockScreenProps> = ({
  unlockPasscode,
  unlockError,
  unlockShake,
  onPasscodeChange,
}) => {
  return (
    <div
      onClick={() => {
        const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
        input?.focus();
      }}
      className="flex-1 flex flex-col items-center justify-center p-6 text-center font-sans bg-transparent select-none cursor-text liquid-backdrop-enter"
    >
      <div
        className={cn(
          'w-full max-w-[340px] p-6 rounded-[26px] bg-white dark:bg-[#1c1c1e] border border-black/10 dark:border-white/12 shadow-[0_16px_40px_rgba(0,0,0,0.12)] flex flex-col items-center relative apple-modal-enter',
          unlockShake && 'apple-shake'
        )}
      >
        <div className="w-14 h-14 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] mb-3">
          <SFLock size={26} />
        </div>
        <h3 className="text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight">
          Ghi chú đã được khóa
        </h3>
        <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] mt-1 text-center">
          Nhập mã PIN 6 số để mở khóa ghi chú này
        </p>

        {/* 6 PIN Indicator Circles - Apple HIG style, auto-captures keyboard input */}
        <div className="flex items-center gap-3.5 my-6 relative cursor-pointer">
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const isFilled = idx < unlockPasscode.length;
            return (
              <div
                key={idx}
                className={cn(
                  'w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color] duration-180',
                  isFilled
                    ? unlockError
                      ? 'bg-rose-500 shadow-xs scale-110'
                      : 'bg-[#0071e3] shadow-xs scale-110'
                    : 'border-2 border-black/25 dark:border-white/30 bg-transparent'
                )}
              />
            );
          })}

          {/* Hidden input overlays circles so clicks always focus & receive input */}
          <input
            id="note-unlock-pin-hidden"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            autoFocus
            value={unlockPasscode}
            onChange={(e) => onPasscodeChange(e.target.value)}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          />
        </div>

        {unlockError && (
          <p className="text-[12px] text-rose-500 font-medium animate-in fade-in duration-150">
            {unlockError}
          </p>
        )}
      </div>
    </div>
  );
};
