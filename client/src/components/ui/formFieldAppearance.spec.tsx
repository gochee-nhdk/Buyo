import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('react-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-dom')>(),
  createPortal: (node: React.ReactNode) => node,
}));

import { AccountDrawerForm } from '@/components/forms/AccountDrawerForm';
import { LinkDrawerForm } from '@/components/forms/LinkDrawerForm';
import { StoreDrawerForm } from '@/components/forms/StoreDrawerForm';
import { POManualFormModal } from '@/features/po/POManualFormModal';
import { Input } from './input';
import { AppleListbox } from './AppleListbox';
import { AppleDatePicker } from './AppleDatePicker';
import { AppleDateTimePicker } from './AppleDateTimePicker';

const readSrc = (relative: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '../../', relative), 'utf8');

function formFields(html: string): string[] {
  return (html.match(/<(?:input|textarea)\b[^>]*>|<button\b[^>]*aria-haspopup="(?:listbox|dialog)"[^>]*>/g) || [])
    .filter((tag) => !/\btype="(?:hidden|checkbox|radio|file|range|color)"/.test(tag));
}

function expectFieldWells(html: string, minimum: number) {
  const controls = formFields(html);
  expect(controls.length).toBeGreaterThanOrEqual(minimum);
  for (const control of controls) {
    expect(control, `Missing common field well: ${control.slice(0, 220)}`).toContain('apple-input-focus');
  }
}

describe('Unified form wells in Account, Link, Store and manual PO', () => {
  const noop = () => {};
  const save = async () => {};
  beforeAll(() => {
    vi.stubGlobal('document', { body: {} });
  });
  afterAll(() => vi.unstubAllGlobals());

  it('gives every rendered account input, including the password and note textarea, the same canonical well', () => {
    const html = renderToStaticMarkup(<AccountDrawerForm isOpen onClose={noop} onSave={save} />);
    expectFieldWells(html, 6);
    expect(html).toContain('id="account-password"');
    expect(html).toContain('id="account-note"');
  });

  it('covers Link dropdown, note and Store fields without putting strokes on action buttons', () => {
    const link = renderToStaticMarkup(<LinkDrawerForm isOpen onClose={noop} onSave={save} />);
    const store = renderToStaticMarkup(<StoreDrawerForm isOpen onClose={noop} onSave={save} />);
    expectFieldWells(link, 5);
    expectFieldWells(store, 4);
    expect(link).toContain('aria-haspopup="listbox"');
    expect(link.match(/<button\b[^>]*type="submit"[^>]*>/)?.[0]).not.toContain('apple-input-focus');
  });

  it('covers PO dates, project folder, notes and all five SKU cells', () => {
    const html = renderToStaticMarkup(<POManualFormModal isOpen onClose={noop} onSubmit={save} />);
    expectFieldWells(html, 12);
    for (const key of ['code', 'name', 'uom', 'qty', 'price']) {
      const tag = html.match(new RegExp(`<input\\b[^>]*id="po-sku-${key}-[^"]+"[^>]*>`))?.[0];
      expect(tag).toContain('apple-input-focus');
    }
  });

  it('preserves the shared error, disabled and expanded accessibility states', () => {
    const input = renderToStaticMarkup(<Input label="Tên" error="Thiếu" disabled />);
    const select = renderToStaticMarkup(<AppleListbox value="" onChange={noop} options={['Hệ thống']} error="Thiếu" disabled />);
    const date = renderToStaticMarkup(<AppleDatePicker value="" onChange={noop} disabled />);
    const dateTime = renderToStaticMarkup(<AppleDateTimePicker value="2026-12-31T09:00" onChange={noop} />);
    for (const html of [input, select, date, dateTime]) expectFieldWells(html, 1);
    expect(input).toContain('aria-invalid="true"');
    expect(select).toContain('aria-invalid="true"');
    expect(select).toContain('aria-expanded="false"');
    expect(date).toContain('disabled=""');
  });
});

describe('Canonical form well stylesheet contract', () => {
  const css = readSrc('index.css');

  it('uses the same one-pixel inset outline for the old recessed class and all other focused field wells, without resizing controls', () => {
    const match = css.match(/\.apple-input-recessed,\s*\.apple-input-focus:where\(:not\(\.glass-input\)\)\s*\{([^}]+)\}/);
    expect(match?.[1]).toContain('inset 0 0 0 1px var(--fm-field-stroke)');
    expect(match?.[1]).not.toMatch(/\bborder(?:-width)?:|\bpadding:|\bheight:|\bwidth:/);
    expect(css).toContain('--fm-field-stroke: rgba(15, 23, 42, 0.09);');
    expect(css).toContain('--fm-field-stroke: rgba(255, 255, 255, 0.11);');
    expect(css).toContain('.apple-input-on-dark');
  });

  it('keeps active portal triggers blue and invalid fields red, and excludes disabled controls from hover styling', () => {
    expect(css).toMatch(/\.apple-input-focus\[aria-expanded="true"\]:not\(:disabled\)\s*\{\s*box-shadow: var\(--fm-focus-ring-shadow\)/);
    expect(css).toMatch(/\.apple-input-focus\[aria-invalid="true"\]\s*\{\s*box-shadow: inset 0 0 0 1px var\(--fm-field-invalid-stroke\)/);
    expect(css).toMatch(/\.apple-input-focus\[aria-invalid="true"\]\[aria-expanded="true"\]:not\(:disabled\)[\s\S]*?0 0 0 4px var\(--fm-field-invalid-halo\)/);
    expect(css).toContain(':not(:disabled):not([aria-disabled="true"]):not([aria-expanded="true"])');
  });

  it('retains real system-colored field outlines when Windows forced colors suppress CSS shadows', () => {
    const forcedColors = css.slice(css.indexOf('@media (forced-colors: active)'));
    expect(forcedColors).toMatch(/\.apple-input-recessed,\s*\.apple-input-focus\s*\{\s*outline: 1px solid CanvasText !important/);
    expect(forcedColors).toContain('outline-color: GrayText !important');
    expect(forcedColors).toContain('outline: 2px solid Highlight !important');
  });

  it('covers PO folder search and receipt tracking, Note reminder email/SMTP, and compound time field without outlining their child text inputs', () => {
    const fields = [
      ['features/po/POFolderBar.tsx', 'aria-label="Tìm thư mục"'],
      ['features/po/PODetailDrawer.tsx', 'id={trackingNoteId}'],
      ['components/notes/quick-note/QuickNoteReminderModals.tsx', 'value={reminderEmail}'],
      ['components/notes/quick-note/QuickNoteReminderModals.tsx', 'value={smtpEmailInput}'],
      ['components/notes/quick-note/QuickNoteReminderModals.tsx', 'value={smtpPassInput}'],
    ];
    for (const [file, marker] of fields) {
      const src = readSrc(file);
      const index = src.indexOf(marker);
      expect(index, `${file} ${marker}`).toBeGreaterThan(-1);
      expect(src.slice(index, src.indexOf('/>', index))).toContain('apple-input-focus');
    }
    const timePicker = readSrc('components/ui/AppleDateTimePicker.tsx');
    expect(timePicker).toContain('bg-[#f2f2f7] dark:bg-[#2c2c2e] flex items-center apple-input-focus');
    expect(timePicker).toContain('bg-transparent text-[#1d1d1f] dark:text-white border-0 p-0 focus:ring-0 focus:outline-none');
  });
});
