import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { GlobalInlineSearch } from './GlobalInlineSearch';
import {
  HighlightedText,
  normalizeSearchText,
  scoreMatch,
  type PaletteItem,
} from './globalSearchEngine';

const makeItem = (overrides: Partial<PaletteItem>): PaletteItem => ({
  type: 'setting',
  id: 'test-1',
  label: 'Sao lưu & phục hồi dữ liệu',
  sub: 'Xuất nhập file .buyobackup mã hóa',
  tag: 'Cài đặt',
  searchText: 'backup buyobackup',
  icon: <span>I</span>,
  iconBg: 'bg-blue-500/12',
  iconColor: 'text-blue-600',
  ...overrides,
});

describe('globalSearchEngine Vietnamese diacritic-insensitive matching', () => {
  it('normalizes Vietnamese diacritics and đ/Đ accurately', () => {
    expect(normalizeSearchText('Đơn PO Giao Hàng')).toBe('don po giao hang');
    expect(normalizeSearchText('  Sao   lưu & phục hồi  ')).toBe('sao luu & phuc hoi');
  });

  it('scores exact, prefix, substring, tag, and non-matching queries in priority order', () => {
    const backupItem = makeItem({ label: 'Sao lưu dữ liệu', tag: 'Cài đặt' });
    const exactScore = scoreMatch(backupItem, ['sao', 'luu', 'du', 'lieu']);
    const prefixScore = scoreMatch(backupItem, ['sao', 'luu']);
    const containsScore = scoreMatch(backupItem, ['du', 'lieu']);
    const tagScore = scoreMatch(backupItem, ['cai', 'dat']);
    const subScore = scoreMatch(backupItem, ['buyobackup']);
    const missScore = scoreMatch(backupItem, ['khongtontai']);

    expect(exactScore).toBe(100);
    expect(prefixScore).toBe(85);
    expect(containsScore).toBe(70);
    expect(tagScore).toBe(50);
    expect(subScore).toBe(30);
    expect(missScore).toBe(0);
  });

  it('highlights diacritic-insensitive matches without altering original Vietnamese text', () => {
    const html = renderToStaticMarkup(
      <HighlightedText text="Quản lý Đơn PO" query="don po" />
    );
    expect(html).toContain('<mark');
    expect(html).toContain('>Đơn PO</mark>');
  });
});

describe('GlobalInlineSearch topbar capsule contract', () => {
  it('renders a direct inline combobox input, Ctrl+K hint, expand button, and mobile trigger when query is empty', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <GlobalInlineSearch
          isMac={false}
          query=""
          onQueryChange={() => {}}
          onExpandToModal={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('role="combobox"');
    expect(html).toContain('placeholder="Tìm kiếm nhanh"');
    expect(html).toContain('Ctrl + K');
    expect(html).toContain('apple-desktop-kbd');
    expect(html).toContain('aria-label="Mở rộng hộp thoại tìm kiếm"');
    expect(html).not.toContain('aria-label="Xóa từ khóa"');
    // Spring slide-out capsule class and resting width delta
    expect(html).toContain('apple-inline-search-pill');
    expect(html).toContain('sm:w-44 md:w-52 lg:w-60');
    // Mobile circular search trigger wrapped in sm:hidden container with 44x44px touch target
    expect(html).toContain('<div class="sm:hidden shrink-0"><button');
    expect(html).toContain('liquid-lens-circle w-11 h-11');
    expect(html).not.toContain('sm:hidden liquid-lens-circle');
    expect(html).not.toContain('z-popover');
    // Zero prohibited Apple HIG styles
    expect(html).not.toContain(['backdrop', 'blur'].join('-'));
    expect(html).not.toContain(['backdrop', 'filter'].join('-'));
    expect(html).not.toContain(['transition', 'all'].join('-'));
    expect(html).not.toContain(['ease', '['].join('-'));
  });

  it('renders Clear (X) button and preserves typed query while keeping Expand button visible', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <GlobalInlineSearch
          isMac={true}
          query="sao luu"
          onQueryChange={() => {}}
          onExpandToModal={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('value="sao luu"');
    expect(html).toContain('aria-label="Xóa từ khóa"');
    expect(html).toContain('aria-label="Mở rộng hộp thoại tìm kiếm"');
    expect(html).toContain('sm:w-64 md:w-72 lg:w-[360px]');
    expect(html).not.toContain('⌘ K</kbd>');
  });

  it('keeps the full-bleed footer expand button flush on active press and dismisses mobile overlay instantly', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/GlobalInlineSearch.tsx'),
      'utf8'
    );
    const footerStart = src.indexOf('Streamlined Full-Bleed Footer Expand CTA');
    expect(footerStart).toBeGreaterThan(-1);
    const buttonOpenStart = src.indexOf('<button', footerStart);
    const classStart = src.indexOf('className="', buttonOpenStart) + 'className="'.length;
    const classEnd = src.indexOf('"', classStart);
    const buttonClassName = src.slice(classStart, classEnd);
    const innerMarkup = src.slice(classEnd, src.indexOf('</button>', classEnd));

    expect(buttonClassName).toContain('group');
    expect(buttonClassName).toContain('shrink-0');
    expect(buttonClassName).toContain('outline-none');
    expect(buttonClassName).toContain('active:bg-[#0071e3]/16');
    expect(buttonClassName).toContain('focus-visible:ring-inset');
    expect(buttonClassName).not.toContain('active:scale-');
    expect(buttonClassName).not.toContain('transform');
    expect(innerMarkup).toContain('group-active:scale-[0.985]');

    const expandStart = src.indexOf('const handleExpand = useCallback(');
    expect(expandStart).toBeGreaterThan(-1);
    const expandSection = src.slice(expandStart, src.indexOf('useImperativeHandle', expandStart));
    expect(expandSection).toContain('if (mobileOverlayOpen)');
    expect(expandSection).toContain('setInstantDismissMobile(true)');
    expect(expandSection).toContain('[query, mobileOverlayOpen, closeAll, onExpandToModal]');
  });
});
