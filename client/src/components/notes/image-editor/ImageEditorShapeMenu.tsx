import React from 'react';
import { SFSquare } from 'sf-symbols-lib';
import { cn } from '../../../lib/utils';
import type { ShapeVariant } from './types';

export interface ImageEditorShapeMenuProps {
  menuRef: React.RefObject<HTMLDivElement | null>;
  isActive: boolean;
  isOpen: boolean;
  shouldRender: boolean;
  isExiting: boolean;
  selectedShapeVariant: ShapeVariant;
  springIconBtnClass: string;
  onTriggerClick: () => void;
  onSelectShape: (variant: ShapeVariant) => void;
}

const SHAPE_OPTIONS: Array<{ id: ShapeVariant; label: string; icon: React.ReactNode }> = [
  {
    id: 'rect',
    label: 'Chữ nhật',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" />
      </svg>
    ),
  },
  {
    id: 'roundRect',
    label: 'Bo tròn góc',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" rx="5" />
      </svg>
    ),
  },
  {
    id: 'circle',
    label: 'Hình tròn / Elip',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="9" />
      </svg>
    ),
  },
  {
    id: 'triangle',
    label: 'Tam giác',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <polygon points="12 3 22 21 2 21" />
      </svg>
    ),
  },
  {
    id: 'star',
    label: 'Ngôi sao',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    ),
  },
];

export const ImageEditorShapeMenu: React.FC<ImageEditorShapeMenuProps> = React.memo(
  ({
    menuRef,
    isActive,
    isOpen,
    shouldRender,
    isExiting,
    selectedShapeVariant,
    springIconBtnClass,
    onTriggerClick,
    onSelectShape,
  }) => {
    return (
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={onTriggerClick}
          aria-label="Kẻ khung hình học"
          aria-pressed={isActive}
          aria-expanded={isOpen}
          className={cn(
            'w-8 h-8 rounded-full flex items-center justify-center relative',
            springIconBtnClass,
            isActive
              ? 'bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]'
              : 'text-white/75 hover:text-white hover:bg-white/12'
          )}
          title="Kẻ khung hình học (Phím U - Vuông, Bo góc, Tròn, Elip, Tam giác, Ngôi sao)"
        >
          {selectedShapeVariant === 'circle' || selectedShapeVariant === 'ellipse' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <circle cx="12" cy="12" r="9" />
            </svg>
          ) : selectedShapeVariant === 'roundRect' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <rect x="3" y="3" width="18" height="18" rx="5" />
            </svg>
          ) : selectedShapeVariant === 'triangle' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polygon points="12 3 22 21 2 21" />
            </svg>
          ) : selectedShapeVariant === 'star' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          ) : (
            <SFSquare size={15} />
          )}
        </button>

        {shouldRender && (
          <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50">
            <div
              className={cn(
                'rounded-2xl bg-[#1c1c1e] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.16)] p-1.5 flex items-center gap-1 select-none text-white',
                isExiting ? 'apple-picker-close-up' : 'apple-picker-open-up'
              )}
            >
              {SHAPE_OPTIONS.map((s) => {
                const active = selectedShapeVariant === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectShape(s.id)}
                    aria-label={s.label}
                    aria-pressed={active}
                    className={cn(
                      'w-8 h-8 rounded-full flex items-center justify-center',
                      springIconBtnClass,
                      active
                        ? 'bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.45)]'
                        : 'text-white/75 hover:text-white hover:bg-white/12'
                    )}
                    title={s.label}
                  >
                    {s.icon}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }
);
