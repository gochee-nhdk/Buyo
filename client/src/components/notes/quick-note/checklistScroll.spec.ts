import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { clampChecklistScrollTop, getChecklistKeyboardScrollTop, getChecklistRevealTop, getChecklistWheelPixels, revealChecklistControl, shouldScrollChecklistCanvas } from './checklistScroll';

describe('Quick Note To-do scroll owner', () => {
  it('keeps a bounded list owner in normal and compact windows, and switches to the canvas only when chrome consumes it', () => {
    expect(shouldScrollChecklistCanvas(532, 132, 48)).toBe(false);
    expect(shouldScrollChecklistCanvas(312, 34, 24)).toBe(false);
    expect(shouldScrollChecklistCanvas(182, 132, 48)).toBe(true); // short keyboard viewport
    expect(shouldScrollChecklistCanvas(320, 205, 48)).toBe(true); // voice HUD / wrapped chrome
    expect(shouldScrollChecklistCanvas(340, 205, 48)).toBe(true);
    expect(shouldScrollChecklistCanvas(341, 205, 48)).toBe(false);
  });
  it('normalizes mouse wheel pixels, line deltas and page deltas and clamps at both boundaries', () => {
    const metrics = { scrollTop: 140, scrollHeight: 520, clientHeight: 240 };
    expect(getChecklistWheelPixels(3, 1, 240)).toBe(48);
    expect(getChecklistWheelPixels(0.5, 0, 240)).toBe(0.5);
    expect(getChecklistWheelPixels(1, 2, 240)).toBe(240);
    expect(clampChecklistScrollTop(metrics, 999)).toBe(280);
    expect(clampChecklistScrollTop(metrics, -20)).toBe(0);
    expect(clampChecklistScrollTop({ scrollTop: 0, scrollHeight: 40, clientHeight: 80 }, 16)).toBe(0);
  });
  it('keyboard scrolling can reach the first and last task without scrolling the parent page', () => {
    const metrics = { scrollTop: 100, scrollHeight: 650, clientHeight: 220 };
    expect(getChecklistKeyboardScrollTop('End', metrics)).toBe(430);
    expect(getChecklistKeyboardScrollTop('Home', metrics)).toBe(0);
    expect(getChecklistKeyboardScrollTop('PageDown', metrics)).toBe(288);
    expect(getChecklistKeyboardScrollTop('PageUp', metrics)).toBe(0);
    expect(getChecklistKeyboardScrollTop('ArrowDown', metrics)).toBe(144);
    expect(getChecklistKeyboardScrollTop('ArrowUp', metrics)).toBe(56);
    expect(getChecklistKeyboardScrollTop(' ', metrics, true)).toBe(0);
    expect(getChecklistKeyboardScrollTop('Enter', metrics)).toBeNull();
  });
  it('reveals a focused item by scrolling only the current owner, including animated/scaled Note geometry', () => {
    const metrics = { scrollTop: 50, scrollHeight: 700, clientHeight: 200 };
    expect(getChecklistRevealTop(metrics, { top: 100, bottom: 300 }, { top: 150, bottom: 190 })).toBe(50);
    expect(getChecklistRevealTop(metrics, { top: 100, bottom: 300 }, { top: 340, bottom: 384 })).toBe(140);
    expect(getChecklistRevealTop(metrics, { top: 100, bottom: 300 }, { top: 80, bottom: 124 })).toBe(24);
    // 0.5x scale during a compact window morph: 45 viewport px = 90 scroll px.
    expect(getChecklistRevealTop(metrics, { top: 100, bottom: 200 }, { top: 219, bottom: 242 })).toBe(140);
  });
  it('does not scroll a different note or the document when revealing a task', () => {
    const row = { getBoundingClientRect: () => ({ top: 340, bottom: 384, height: 44 }) };
    const item = { closest: () => row };
    let belongs = false;
    const owner = { contains: () => belongs, scrollTop: 50, scrollHeight: 700, clientHeight: 200, getBoundingClientRect: () => ({ top: 100, bottom: 300, height: 200 }) };
    revealChecklistControl(owner as unknown as HTMLElement, item as unknown as HTMLElement);
    expect(owner.scrollTop).toBe(50);
    belongs = true;
    revealChecklistControl(owner as unknown as HTMLElement, item as unknown as HTMLElement);
    expect(owner.scrollTop).toBe(140);
  });
  it('wires mutually exclusive checklist owners and never returns to a shrinking clipped card or global focus selector', () => {
    const source = readFileSync(new URL('../QuickNoteWindow.tsx', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../../../index.css', import.meta.url), 'utf8');
    expect(source).toContain("checklistScrollWholeCanvas ? 'flex-none overflow-visible' : 'flex-1 apple-checklist-scroll apple-thin-scrollbar fm-scroll-stable'");
    expect(source).toContain("editorMode === 'checklist' && checklistScrollWholeCanvas ? 'apple-checklist-scroll apple-thin-scrollbar fm-scroll-stable' : 'overflow-hidden'");
    expect(source).not.toContain('flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-0 py-0.5');
    expect(source).toContain('data-checklist-line-index={row.lineIndex}');
    expect(source).not.toContain("document.querySelectorAll<HTMLInputElement>('.checklist-item-input')");
    expect(source).toContain("root.addEventListener('wheel', onWheel, { passive: false })");
    expect(css).toMatch(/\.apple-checklist-scroll\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;[^}]*touch-action:\s*pan-y;/);
  });
});
