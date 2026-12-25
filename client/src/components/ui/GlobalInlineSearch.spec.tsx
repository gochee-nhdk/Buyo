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

  it('scores exact code, exact label, prefix, substring, tag, fuzzy typo, and non-matching queries in priority order', () => {
    const poItem = makeItem({
      type: 'po',
      id: 'po-1',
      label: '124442',
      poNumber: '124442',
      exactCode: '124442',
      sub: 'NCC Dalat Hasfarm • DC01 • Giao 2026-12-26',
      tag: 'Đơn PO',
      searchText: '8934567890123 sua tuoi vinamilk qua han du an tet 2027',
    });
    const backupItem = makeItem({ label: 'Sao lưu dữ liệu', tag: 'Cài đặt' });
    const exactCodeScore = scoreMatch(poItem, ['124442']);
    const exactScore = scoreMatch(backupItem, ['sao', 'luu', 'du', 'lieu']);
    const prefixScore = scoreMatch(backupItem, ['sao', 'luu']);
    const containsScore = scoreMatch(backupItem, ['du', 'lieu']);
    const tagScore = scoreMatch(backupItem, ['cai', 'dat']);
    const barcodeScore = scoreMatch(poItem, ['8934567890123']);
    const folderScore = scoreMatch(poItem, ['tet', '2027']);
    const typoScore = scoreMatch(backupItem, ['buyobakcup']);
    const missScore = scoreMatch(backupItem, ['khongtontai']);

    expect(exactCodeScore).toBeGreaterThan(exactScore);
    expect(exactScore).toBe(100);
    expect(prefixScore).toBe(85);
    expect(containsScore).toBe(70);
    expect(tagScore).toBe(50);
    expect(barcodeScore).toBeGreaterThan(0);
    expect(folderScore).toBeGreaterThan(0);
    expect(typoScore).toBeGreaterThan(0);
    expect(missScore).toBe(0);
  });

  it('highlights multiple matched tokens cleanly (diacritic-insensitive)', () => {
    const html = renderToStaticMarkup(
      <HighlightedText text="Quản lý Đơn PO Giao Hôm Nay" query="don hom" />
    );
    expect(html).toContain('>Đơn</mark>');
    expect(html).toContain('>Hôm</mark>');
  });
});

describe('GlobalInlineSearch topbar capsule contract', () => {
  it('renders a direct inline combobox input, Ctrl+K hint, no topbar expand button, and mobile trigger when query is empty', () => {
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
    expect(html).not.toContain('aria-label="Mở rộng hộp thoại tìm kiếm"');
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

  it('renders Clear (X) button and preserves typed query without topbar expand button', () => {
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
    expect(html).not.toContain('aria-label="Mở rộng hộp thoại tìm kiếm"');
    expect(html).toContain('sm:w-64 md:w-72 lg:w-[360px]');
    expect(html).not.toContain('⌘ K</kbd>');
  });

  it('keeps the full-bleed footer expand button labeled Mở rộng tìm kiếm, flush on press, with mobile safe-area padding inside CTA', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/GlobalInlineSearch.tsx'),
      'utf8'
    );
    const footerStart = src.indexOf('Streamlined Full-Bleed Footer Expand CTA');
    expect(footerStart).toBeGreaterThan(-1);
    const buttonOpenStart = src.indexOf('<button', footerStart);
    const buttonEnd = src.indexOf('</button>', buttonOpenStart);
    const buttonMarkup = src.slice(buttonOpenStart, buttonEnd);

    expect(buttonMarkup).toContain('group');
    expect(buttonMarkup).toContain('shrink-0');
    expect(buttonMarkup).toContain('outline-none');
    expect(buttonMarkup).toContain('active:bg-[#0071e3]/16');
    expect(buttonMarkup).toContain('focus-visible:ring-inset');
    expect(buttonMarkup).toContain('group-active:scale-[0.985]');
    expect(buttonMarkup).toContain("Mở rộng tìm kiếm'");
    expect(buttonMarkup).not.toContain('Mở rộng tìm kiếm nâng cao');
    expect(buttonMarkup).toContain('pb-[calc(env(safe-area-inset-bottom,0px)+0.625rem)]');

    const expandStart = src.indexOf('const handleExpand = useCallback(');
    expect(expandStart).toBeGreaterThan(-1);
    const expandSection = src.slice(expandStart, src.indexOf('useImperativeHandle', expandStart));
    expect(expandSection).toContain('if (mobileOverlayOpen)');
    expect(expandSection).toContain('setInstantDismissMobile(true)');
    expect(expandSection).toContain('[query, mobileOverlayOpen, closeAll, onExpandToModal]');
  });
});
