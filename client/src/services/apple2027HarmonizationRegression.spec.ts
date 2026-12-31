import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCalendarMonthCells,
  formatCalendarISO,
  getAppleCalendarDayClass,
  WEEKDAYS_VI,
  MONTH_NAMES_VI,
} from '../components/ui/AppleCalendarGrid';
import {
  PO_DRAG_MIME,
  PO_DRAG_IDS_MIME,
  PO_DRAG_TEXT_PREFIX,
  serializeDraggedPOIds,
  extractDraggedPOIds,
} from '../features/po/POFolderBar';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

describe('Apple 2027 UX/UI Harmonization and 60-120 FPS Polish Regression Suite', () => {
  describe('Task 1: Scalable Apple 2027 3-Zone POFolderBar', () => {
    const src = readSrc('features/po/POFolderBar.tsx');

    it('implements a 3-zone toolbar with sticky right create button and searchable folder manager popover', () => {
      expect(src).toContain('flex items-center justify-between gap-2');
      expect(src).toContain('Thư mục mới');
      expect(src).toContain('Tìm thư mục...');
      expect(src).toContain('Đã ghim');
      expect(src).toContain('Tất cả thư mục');
      expect(src).toContain('Tạo thư mục mới');
      expect(src).toContain('w-[320px] max-w-[calc(100vw-2rem)]');
      expect(src).toContain('createPortal');
      expect(src).toContain('zIndexTokens.dropdown');
    });

    it('supports drag-over auto-open for the Folder Manager Popover and preserves drag helpers', () => {
      expect(src).toContain('300');
      expect(PO_DRAG_MIME).toBeTruthy();
      expect(PO_DRAG_IDS_MIME).toBeTruthy();
      expect(PO_DRAG_TEXT_PREFIX).toBeTruthy();

      const serialized = serializeDraggedPOIds(['po-1', 'po-2', 'po-1']);
      expect(JSON.parse(serialized)).toEqual(['po-1', 'po-2']);

      const mockDT = {
        getData: (type: string) => {
          if (type === PO_DRAG_IDS_MIME) return serialized;
          return '';
        },
      } as unknown as DataTransfer;
      expect(extractDraggedPOIds(mockDT)).toEqual(['po-1', 'po-2']);
    });

    it('preserves releaseQa POFolderBar contracts', () => {
      expect(src).not.toContain('stat.urgent > 0');
      expect(src).toContain('border-0 shadow-[0_1px_3px_rgba(15,23,42,0.06)]');
      expect(src).not.toContain('border-dashed');
    });
  });

  describe('Task 2: QuickNoteWindow Writing Tools deduplication and editor bounds clamping', () => {
    const src = readSrc('components/notes/QuickNoteWindow.tsx');

    it('removes redundant outer Writing Tools trigger and dead showCompactAiMenu state', () => {
      expect(src).not.toContain('showCompactAiMenu');
      expect(src).not.toContain('compactAiMenuRef');
      expect(src).not.toContain('compactAiPresence');
      expect(src).not.toContain('handleExecuteWritingTool');
    });

    it('keeps Writing Tools in the floating selection toolbar and clamps popover inside editor bounds', () => {
      expect(src).toContain('Writing Tools');
      expect(src).toContain('openMenuUp');
      expect(src).toContain('maxMenuHeight');
      expect(src).toContain('computeSelectionToolbarGeometry(editorRect, noteRect, viewportRect, selectedLines)');
      expect(src).toContain('toolbarCoords.maxMenuHeight');
    });
  });

  describe('Task 3A: QuickNoteWindow GPU-composited FLIP compact/expanded morph animation', () => {
    const src = readSrc('components/notes/QuickNoteWindow.tsx');

    it('uses GPU-composited Web Animations API FLIP morph with translate3d and scale3d', () => {
      expect(src).toContain('compactMorphPrevRectRef');
      expect(src).toContain('compactMorphAnimRef');
      expect(src).toContain('el.animate(');
      expect(src).toContain('translate3d(');
      expect(src).toContain('scale3d(');
      expect(src).toContain('cubic-bezier(0.22, 1, 0.36, 1)');
    });
  });

  describe('Task 3B: Uniform fixed attachment card dimensions in index.css', () => {
    const css = readSrc('index.css');

    it('locks .apple-file-attachment to uniform 420px max-width and 60px fixed height', () => {
      expect(css).toMatch(/\.apple-file-attachment\s*\{[^}]*width:\s*min\(100%,\s*420px\)/s);
      expect(css).toMatch(/\.apple-file-attachment\s*\{[^}]*max-width:\s*420px/s);
      expect(css).toMatch(/\.apple-file-attachment\s*\{[^}]*height:\s*60px;\s*min-height:\s*60px;\s*max-height:\s*60px/s);
      expect(css).toMatch(/\.apple-file-icon\s*\{[^}]*width:\s*40px;\s*height:\s*40px/s);
      expect(css).toMatch(/\.apple-file-icon-ribbon\s*\{[^}]*width:\s*calc\(100%\s*-\s*8px\)/s);
    });
  });

  describe('Task 4: Apple 2027 HIG Inset Grouped POReminderSettingsModal', () => {
    const src = readSrc('features/po/POReminderSettingsModal.tsx');

    it('uses Apple 2027 header squircle, sentence-case headings, borderless inset grouped cards, symmetric channel badges, and soft inputs', () => {
      expect(src).toContain('bg-gradient-to-b from-[#ff9f0a] to-[#ff7a00]');
      expect(src).toContain('Tự động theo dõi lịch giao hàng theo múi giờ Việt Nam');
      expect(src).toContain('rounded-[18px] bg-white dark:bg-[#1c1c1e]');
      expect(src).toContain('opacity-50 pointer-events-none');
      expect(src).toContain('w-7 h-7 rounded-[8px]');
      expect(src).toContain('apple-input-focus');
      expect(src).not.toContain('uppercase');
      expect(src).not.toMatch(/\bring-1\b/);
      expect(src).not.toMatch(/\bborder(?:-[btlr])?\s+border-/);
    });
  });

  describe('Task 5: Unified Apple 2027 Calendar Design System', () => {
    const datePickerSrc = readSrc('components/ui/AppleDatePicker.tsx');
    const dateTimePickerSrc = readSrc('components/ui/AppleDateTimePicker.tsx');
    const columnFilterSrc = readSrc('features/po/POColumnFilterPopover.tsx');

    it('builds exact 4-row, 5-row, and 6-row month grids with zero trailing empty weeks', () => {
      // Feb 2021 starts on Monday and has 28 days -> exactly 4 rows (28 cells)
      const feb2021 = buildCalendarMonthCells(2021, 1);
      expect(feb2021).toHaveLength(28);
      expect(feb2021.every((c) => c.inMonth)).toBe(true);
      expect(feb2021[0].iso).toBe('2021-02-01');
      expect(feb2021[27].iso).toBe('2021-02-28');

      // Feb 2026 starts on Sunday (offset 6) and has 28 days -> 35 cells (5 rows)
      const feb2026 = buildCalendarMonthCells(2026, 1);
      expect(feb2026).toHaveLength(35);
      expect(feb2026.filter((c) => c.inMonth)).toHaveLength(28);

      // March 2026 starts on Sunday (offset 6) and has 31 days -> 37 -> 42 cells (6 rows)
      const mar2026 = buildCalendarMonthCells(2026, 2);
      expect(mar2026).toHaveLength(42);
      expect(mar2026.filter((c) => c.inMonth)).toHaveLength(31);

      expect(WEEKDAYS_VI).toEqual(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);
      expect(MONTH_NAMES_VI).toHaveLength(12);
      expect(formatCalendarISO(2026, 11, 26)).toBe('2026-12-26');
    });

    it('applies unified borderless Today highlight pill and Selected Apple Blue pill styling', () => {
      const todayClass = getAppleCalendarDayClass({
        inMonth: true,
        isSelected: false,
        isToday: true,
      });
      expect(todayClass).toContain('bg-[#0071e3]/14');
      expect(todayClass).not.toContain('ring-1');
      expect(todayClass).not.toContain('border');

      const selectedClass = getAppleCalendarDayClass({
        inMonth: true,
        isSelected: true,
        isToday: true,
      });
      expect(selectedClass).toContain('bg-[#0071e3] dark:bg-[#0a84ff] text-white');
    });

    it('wires AppleCalendarGrid into AppleDatePicker, AppleDateTimePicker, and POColumnFilterPopover', () => {
      for (const src of [datePickerSrc, dateTimePickerSrc, columnFilterSrc]) {
        expect(src).toContain('AppleCalendarGrid');
        expect(src).toContain('AppleCalendarHeader');
        expect(src).toContain('AppleCalendarMonthYearPicker');
        expect(src).toContain('buildCalendarMonthCells');
      }
      // Preserve releaseQa contracts
      expect(datePickerSrc).toContain("document.addEventListener('pointerdown'");
      expect(datePickerSrc).toContain('isMobileModal');
      expect(dateTimePickerSrc).toContain('centerWhenTight: true');
      expect(dateTimePickerSrc).toContain('max-h-[calc(100dvh-24px)] overflow-y-auto');
      expect(dateTimePickerSrc).toContain('w < 640 || h < 520');
    });
  });

  describe('Task 6: Bulk Move Folder Control & Right-Aligned Global Actions in PurchaseOrdersPage', () => {
    const src = readSrc('features/po/PurchaseOrdersPage.tsx');

    it('renders untruncated Chuyển thư mục trigger, smart folder membership popover, right-aligned global actions, and zero redundant Bỏ chọn button', () => {
      expect(src).toContain('BulkMoveFolderControl');
      expect(src).toContain('Chuyển thư mục ({selectedCount})');
      expect(src).toContain('whitespace-nowrap');
      expect(src).toContain('Bỏ khỏi thư mục');
      expect(src).toContain('Đã ở đây');
      expect(src).toContain('sm:justify-end sm:ml-auto');
      expect(src).not.toContain('Bỏ chọn');
      expect(src).toContain('w-[260px]');
      expect(src).not.toContain('AppleListbox');
    });
  });

  describe('Task 7: Unified Apple 2027 Focus Ring & Caret Tokens (Light & Dark)', () => {
    const indexCss = readSrc('index.css');
    const todayFocusSrc = readSrc('features/workspace/components/TodayFocusStrip.tsx');
    const workspaceSearchSrc = readSrc('features/workspace/components/WorkspaceSearchBar.tsx');
    const inputPrimitiveSrc = readSrc('components/ui/input.tsx');
    const globalSearchSrc = readSrc('components/ui/GlobalInlineSearch.tsx');

    it('defines canonical focus-ring and caret tokens in :root and .dark plus .apple-input-focus', () => {
      expect(indexCss).toContain('--fm-focus-stroke: rgba(0, 113, 227, 0.55);');
      expect(indexCss).toContain('--fm-focus-halo: rgba(0, 113, 227, 0.16);');
      expect(indexCss).toContain('--fm-focus-ring-shadow: 0 0 0 1px var(--fm-focus-stroke), 0 0 0 4px var(--fm-focus-halo);');
      expect(indexCss).toContain('--fm-focus-caret: #0071e3;');
      expect(indexCss).toContain('--fm-focus-stroke: rgba(41, 151, 255, 0.62);');
      expect(indexCss).toContain('--fm-focus-halo: rgba(41, 151, 255, 0.22);');
      expect(indexCss).toContain('--fm-focus-caret: #2997ff;');
      expect(indexCss).toContain('.apple-input-focus');
      expect(indexCss).toContain('caret-color: var(--fm-focus-caret);');
    });

    it('routes .apple-inline-search-pill focus ring through var(--fm-focus-ring-shadow) without hover override', () => {
      expect(indexCss).toContain('.apple-inline-search-pill:hover:not(:focus-within)');
      expect(indexCss).toContain('.dark .apple-inline-search-pill:hover:not(:focus-within)');
      expect(indexCss).toMatch(/\.apple-inline-search-pill:focus-within[\s\S]*?box-shadow:\s*var\(--fm-focus-ring-shadow\)/);
    });

    it('migrates TodayFocusStrip, WorkspaceSearchBar, Input, and GlobalInlineSearch to canonical focus ring & caret with zero drift', () => {
      expect(todayFocusSrc).toContain('apple-input-focus');
      expect(todayFocusSrc).not.toContain('focus-within:ring-[3px]');
      expect(workspaceSearchSrc).toContain('apple-input-focus');
      expect(inputPrimitiveSrc).toContain('apple-input-focus');
      expect(inputPrimitiveSrc).not.toContain('focus:ring-2');
      expect(globalSearchSrc).toContain("caretColor: 'var(--fm-focus-caret)'");
      expect(globalSearchSrc).toContain('apple-input-focus');
    });
  });

  describe('Task 8: Apple 2027 Recessed Input Surfaces (SmtpTab & App-Wide)', () => {
    const smtpTabSrc = readSrc('features/settings/components/SmtpTab.tsx');
    const aiKeysTabSrc = readSrc('features/settings/components/AiKeysTab.tsx');
    const backupTabSrc = readSrc('features/settings/components/BackupTab.tsx');
    const shieldTabSrc = readSrc('features/settings/components/ShieldTab.tsx');
    const lockScreenSrc = readSrc('components/security/LocalLockScreen.tsx');
    const noteTemplatesSrc = readSrc('components/notes/quick-note/NoteTemplatesModal.tsx');
    const quickPasteSrc = readSrc('components/excel/QuickPasteModal.tsx');

    it('eliminates white-on-white inputs, raw warning emoji, and hardcoded dividers in SmtpTab', () => {
      expect(smtpTabSrc).not.toContain('bg-white dark:bg-white/10');
      expect(smtpTabSrc).not.toContain('border-[#e0e0e0]');
      expect(smtpTabSrc).not.toContain('⚠️');
      expect(smtpTabSrc).toContain('SFExclamationmarkTriangleFill');
      expect(smtpTabSrc).toContain('id="smtp-sender-name-input"');
      expect(smtpTabSrc).toContain('bg-[var(--fm-surface-input)]');
      expect(smtpTabSrc).toContain('apple-input-focus');
    });

    it('unifies all settings, lockscreen, and modal inputs onto --fm-surface-input with zero off-spec backgrounds', () => {
      expect(aiKeysTabSrc).not.toContain('bg-white dark:bg-white/10');
      expect(backupTabSrc).not.toContain('bg-white dark:bg-white/10');
      expect(shieldTabSrc).not.toMatch(/bg-\[#f5f5f7\][^\n]*apple-input-focus/);
      expect(shieldTabSrc).toContain('bg-[var(--fm-surface-input)]');
      expect(lockScreenSrc).not.toMatch(/bg-\[#f5f5f7\][^\n]*apple-input-focus/);
      expect(lockScreenSrc).not.toContain('bg-white dark:bg-black/40');
      expect(noteTemplatesSrc).not.toContain('bg-white/85');
      expect(quickPasteSrc).toContain('bg-[var(--fm-surface-input)]');
    });
  });

  describe('Task 9: POColumnFilterPopover & App-Wide Recessed Editable Input Affordance', () => {
    const indexCss = readSrc('index.css');
    const popoverSrc = readSrc('features/po/POColumnFilterPopover.tsx');
    const inputSrc = readSrc('components/ui/input.tsx');

    it('defines refined Light/Dark --fm-surface-input tokens and .apple-input-recessed before .apple-input-focus', () => {
      expect(indexCss).toContain('--fm-surface-input: #edf0f5;');
      expect(indexCss).toContain('--fm-surface-input: #262632;');
      expect(indexCss).toContain('.apple-input-recessed');
      expect(indexCss).toContain('.dark .apple-input-recessed');
      const recessedIdx = indexCss.indexOf('.apple-input-recessed');
      const focusIdx = indexCss.indexOf('.apple-input-focus {');
      expect(recessedIdx).toBeGreaterThan(-1);
      expect(focusIdx).toBeGreaterThan(recessedIdx);
    });

    it('uses one borderless selected-chip tint in Light/Dark and a separate keyboard focus outline', () => {
      const active = indexCss.match(/\.apple-chip-active\s*\{([^}]+)\}/)?.[1] || '';
      const activeDark = indexCss.match(/\.dark \.apple-chip-active\s*\{([^}]+)\}/)?.[1] || '';
      expect(active).toContain('background-color: rgba(0, 113, 227, 0.12)');
      expect(active).toContain('border: 0');
      expect(active).toContain('box-shadow: none');
      expect(active).not.toContain('inset');
      expect(activeDark).toContain('background-color: rgba(10, 132, 255, 0.20)');
      expect(activeDark).not.toContain('box-shadow');
      expect(indexCss).toMatch(/\.apple-chip-active:focus-visible,\s*\.apple-chip-raised:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--fm-accent\)/);
      const sidebar = readSrc('components/notes/quick-note/QuickNoteSidebar.tsx');
      expect(sidebar).toContain('apple-chip-active text-[#0066cc]');
      expect(sidebar).not.toContain('apple-chip-active bg-');
      expect(popoverSrc).toContain('apple-chip-active text-[#0066cc]');
    });

    it('applies .apple-input-recessed + .apple-input-focus on editable fields while visually separating clickable Đầu số chips', () => {
      expect(inputSrc).toContain('apple-input-recessed apple-input-focus');
      const recessedFocusCount = (popoverSrc.match(/apple-input-recessed apple-input-focus/g) || []).length;
      expect(recessedFocusCount).toBeGreaterThanOrEqual(4); // PO search, Từ số, Đến số, Vendor search
      expect(popoverSrc).toContain('apple-chip-raised text-[#1d1d1f] dark:text-[#f5f5f7]');
      expect(popoverSrc).toContain('apple-chip-active');
      expect(popoverSrc).not.toContain('ring-1');
      expect(popoverSrc).toContain('p-3 select-none');
    });
  });

  describe('Always-On 60-120 FPS Motion Policy Guardrail', () => {
    const touchedFiles = [
      'features/po/POFolderBar.tsx',
      'components/notes/QuickNoteWindow.tsx',
      'index.css',
      'components/ui/input.tsx',
      'features/po/POReminderSettingsModal.tsx',
      'components/ui/AppleCalendarGrid.tsx',
      'components/ui/AppleDatePicker.tsx',
      'components/ui/AppleDateTimePicker.tsx',
      'features/po/POColumnFilterPopover.tsx',
      'features/po/PurchaseOrdersPage.tsx',
    ];

    it('contains zero prefers-reduced-motion or motion-reduce directives in all touched files', () => {
      for (const rel of touchedFiles) {
        const content = readSrc(rel);
        expect(content, `${rel} must not contain prefers-reduced-motion`).not.toMatch(/prefers-reduced-motion/);
        expect(content, `${rel} must not contain motion-reduce:`).not.toMatch(/motion-reduce:/);
      }
    });
  });
});
