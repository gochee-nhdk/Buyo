import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  QUICK_NOTE_LIST_PANEL_ID,
  QuickNoteListDisclosureButton,
  QuickNoteSidebar,
  type QuickNoteSidebarProps,
} from './QuickNoteSidebar';

const noop = vi.fn();
const baseSidebar: QuickNoteSidebarProps = {
  isExiting: false,
  isMobileScreen: false,
  editorMode: 'text',
  filteredNotes: [],
  activeNoteId: undefined,
  unlockedNoteIds: [],
  searchTerm: '',
  onSearchChange: noop,
  onClose: noop,
  onCreateNewNote: noop,
  onSelectNote: noop,
  onToggleLockNote: noop,
  onTogglePinNote: noop,
  onRequestDeleteNote: noop,
};

describe('Unambiguous Notes list disclosure', () => {
  it('closed Notes list renders one sidebar opener and no dangling aria-controls', () => {
    const opener = renderToStaticMarkup(
      <QuickNoteListDisclosureButton isOpen={false} isCompactWindow={false} panelRendered={false} editorMode="text" onOpen={noop} onClose={noop} isMobileScreen={false} />
    );
    expect(opener.match(/<button\b/g)).toHaveLength(1);
    expect(opener).toContain('title="Hiện danh sách ghi chú"');
    expect(opener).toContain('aria-label="Hiện danh sách ghi chú"');
    expect(opener).toContain('aria-expanded="false"');
    expect(opener).not.toContain('aria-controls=');
    expect(opener).toContain('focus-visible:ring-2');
  });

  it('keeps one persistent disclosure in the common leading header slot for both states', () => {
    for (const isMobileScreen of [false, true]) {
      const opener = renderToStaticMarkup(
        <QuickNoteListDisclosureButton isOpen isCompactWindow={false} panelRendered editorMode="text" onOpen={noop} onClose={noop} isMobileScreen={isMobileScreen} />
      );
      const list = renderToStaticMarkup(<QuickNoteSidebar {...baseSidebar} isMobileScreen={isMobileScreen} />);
      expect(opener.match(/<button\b/g)).toHaveLength(1);
      expect(opener).toContain('aria-label="Ẩn danh sách ghi chú"');
      expect(opener).toContain('aria-expanded="true"');
      expect(opener).toContain(`aria-controls="${QUICK_NOTE_LIST_PANEL_ID}"`);
      expect(list).toContain(`id="${QUICK_NOTE_LIST_PANEL_ID}"`);
      expect(list).toContain('role="region" aria-label="Danh sách ghi chú"');
      expect(list).not.toContain('aria-label="Ẩn danh sách ghi chú"');
      expect(list).toContain('h-12 flex items-center gap-2 sm:gap-2.5');
    }
  });

  it('uses the same glyph and stable position for both disclosure endpoints', () => {
    const common = { isCompactWindow: false, panelRendered: true, editorMode: 'text' as const, onOpen: noop, onClose: noop, isMobileScreen: false };
    const opener = renderToStaticMarkup(<QuickNoteListDisclosureButton {...common} isOpen={false} />);
    const close = renderToStaticMarkup(<QuickNoteListDisclosureButton {...common} isOpen />);
    const glyph = (html: string) => html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0];
    expect(glyph(opener)).toBeTruthy();
    expect(glyph(close)).toBe(glyph(opener));
    expect(opener).toContain('text-fm-textSecondary');
    expect(close).toContain('bg-[#0071e3]/10');
    expect(close).toContain('aria-expanded="true"');
    expect(opener).toContain('[@media(pointer:coarse)]:w-11');
    expect(opener.split('<button')[0]).toBe(close.split('<button')[0]);
  });

  it('renders quick filters and omits attachment filtering from checklists', () => {
    const notes = renderToStaticMarkup(<QuickNoteSidebar {...baseSidebar} />);
    const tasks = renderToStaticMarkup(<QuickNoteSidebar {...baseSidebar} editorMode="checklist" />);
    expect(notes).toContain('aria-label="Lọc nhanh ghi chú"');
    expect(notes).toContain('overflow-x-auto overflow-y-hidden touch-pan-x');
    expect(notes).toContain('flex flex-nowrap w-max min-w-full');
    expect(notes).toContain('shrink-0 whitespace-nowrap min-h-7');
    for (const label of ['Tất cả', 'Đã ghim', 'Đã khóa', 'Nhắc việc']) {
      expect(notes).toContain('>' + label + '<');
      expect(tasks).toContain('>' + label + '<');
    }
    expect(notes).toContain('>Có tệp<');
    expect(tasks).not.toContain('>Có tệp<');
  });

  it('compact note window does not gain an inaccessible list opener', () => {
    const opener = renderToStaticMarkup(
      <QuickNoteListDisclosureButton isOpen={false} isCompactWindow panelRendered={false} editorMode="text" onOpen={noop} onClose={noop} isMobileScreen={false} />
    );
    expect(opener).toBe('');
  });

  it('checklist disclosure labels its content in both states, and exiting panel is inert', () => {
    const opener = renderToStaticMarkup(
      <QuickNoteListDisclosureButton isOpen={false} isCompactWindow={false} panelRendered editorMode="checklist" onOpen={noop} onClose={noop} isMobileScreen={false} />
    );
    const exiting = renderToStaticMarkup(<QuickNoteSidebar {...baseSidebar} editorMode="checklist" isExiting />);
    expect(opener).toContain('aria-label="Hiện danh sách việc cần làm"');
    expect(opener).toContain(`aria-controls="${QUICK_NOTE_LIST_PANEL_ID}"`);
    expect(exiting).toContain('aria-label="Danh sách việc cần làm"');
    expect(exiting).not.toContain('aria-label="Ẩn danh sách việc cần làm"');
    expect(exiting).toContain('aria-hidden="true" inert=""');
  });
});

describe('Distinct app navigation and Note list integration', () => {
  const source = (name: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../../', name), 'utf8');

  it('keeps the app navigation toggle and its keyboard shortcut independent from Note list controls', () => {
    const appShell = source('components/layout/AppShell.tsx');
    const note = source('components/notes/QuickNoteWindow.tsx');
    const list = source('components/notes/quick-note/QuickNoteSidebar.tsx');
    expect(appShell).toContain('id="buyo-main-navigation"');
    expect(appShell).toContain('onClick={toggleSidebar}');
    expect(appShell).toContain('aria-expanded={!isSidebarCollapsed}');
    expect(appShell).toContain('aria-label={isSidebarCollapsed ? \'Mở rộng thanh điều hướng chính\' : \'Thu gọn thanh điều hướng chính\'}');
    const toggle = source('components/ui/SidebarToggleButton.tsx');
    expect(appShell).toContain('<SidebarToggleButton');
    expect(note).not.toContain('<SidebarToggleButton');
    expect(list.match(/<SidebarToggleButton/g)).toHaveLength(1);
    expect(toggle).toContain('<SFSidebarLeft size={16} aria-hidden="true"');
    expect(toggle).not.toContain('rotate-180');
    expect(list).not.toContain('<SFListBullet size={16}');
    expect(list).not.toContain('<SFChevronLeft size={15}');
  });

  it('switches record ownership before paint, not during a deferred transition', () => {
    const note = source('components/notes/QuickNoteWindow.tsx');
    const mode = source('components/notes/quick-note/QuickNoteModeSwitcher.tsx');
    expect(note).not.toContain('startTransition(');
    expect(note).toMatch(/Sync the selected record[\s\S]*?useLayoutEffect\(\(\) => \{[\s\S]*?setLocalTitle\(initialTitle\)/);
    expect(note).toContain('activeNoteIdRef.current === activeNote.id');
    expect(note).toContain('state.noteSaveStatuses[activeNote.id]');
    expect(mode).toContain('onKeyDown={handleKeyDown}');
    expect(mode).toContain('tabIndex={!isChecklistActive ? 0 : -1}');
  });

  it('wires both visible buttons to shared disclosure state and restores focus on list-only close including Escape/mobile selection', () => {
    const note = source('components/notes/QuickNoteWindow.tsx');
    expect(note).toContain('ref={noteListDisclosureRef}');
    expect(note).toContain('<QuickNoteListDisclosureButton');
    expect(note).toContain('onOpen={openNoteList}');
    expect(note).toContain('onClose={closeNoteList}');
    expect(note).toContain('button.focus({ preventScroll: true })');
    expect(note).toMatch(/if \(showSidebar && !isCompactWindow\) \{\s*closeNoteList\(\);\s*return;\s*\}\s*handleCloseNote\(\);/);
    expect(note).toMatch(/if \(isMobileScreen && showSidebar\) \{\s*closeNoteList\(\);/);
  });
});
