import React from 'react';
import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SegmentedNavigation, segmentedScrollTarget } from './SegmentedNavigation';

const SAMPLE_ITEMS = [
  { id: 'light', label: 'Sáng', icon: <span>L</span> },
  { id: 'dark', label: 'Tối', icon: <span>D</span> },
  { id: 'auto_time', label: 'Theo giờ', icon: <span>A</span> },
  { id: 'system', label: 'Hệ thống', icon: <span>S</span> },
] as const;

function extractTagClasses(html: string, pattern: RegExp): string[] {
  const matches: string[] = [];
  for (const match of html.matchAll(pattern)) {
    matches.push(match[1] ?? '');
  }
  return matches;
}

describe('SegmentedNavigation width & empty-tail invariant', () => {
  it('enforces inline-flex w-max shrink-0 self-start by default so horizontal scroll parents never crush tabs', () => {
    const html = renderToStaticMarkup(
      <SegmentedNavigation
        items={SAMPLE_ITEMS}
        activeId="light"
        label="Tùy chọn giao diện hệ thống"
        onChange={() => {}}
      />
    );

    const [trackClasses] = extractTagClasses(
      html,
      /<div[^>]*role="tablist"[^>]*class="([^"]*)"/g
    );
    expect(trackClasses).toBeDefined();
    const trackTokens = trackClasses.split(/\s+/);
    expect(trackTokens).toContain('liquid-glass-segmented-track');
    expect(trackTokens).toContain('inline-flex');
    expect(trackTokens).toContain('w-max');
    expect(trackTokens).toContain('shrink-0');
    expect(trackTokens).toContain('self-start');
    expect(trackTokens).not.toContain('max-w-full');
    expect(trackTokens).not.toContain('w-full');

    const tabClassLists = extractTagClasses(
      html,
      /<button[^>]*role="tab"[^>]*class="([^"]*)"/g
    );
    expect(tabClassLists).toHaveLength(SAMPLE_ITEMS.length);
    for (const classes of tabClassLists) {
      const tokens = classes.split(/\s+/);
      expect(tokens).toContain('shrink-0');
      expect(tokens).not.toContain('min-w-0');
      expect(tokens).not.toContain('flex-1');
    }
  });

  it('keeps only the selected theme surface visible while retaining accessible tabs', () => {
    const html = renderToStaticMarkup(
      <SegmentedNavigation items={SAMPLE_ITEMS} activeId="dark" label="Giao diện" quietInactiveHover onChange={() => {}} />,
    );
    expect(html).not.toContain('hover:bg-black/[0.04]');
    expect(html).not.toContain('dark:hover:bg-white/[0.06]');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain('liquid-lens-pill-active');
  });

  it('enforces flex w-full on the track and flex-1 justify-center on every tab button when fullWidth is enabled', () => {
    const html = renderToStaticMarkup(
      <SegmentedNavigation
        items={SAMPLE_ITEMS}
        activeId="dark"
        label="Tùy chọn giao diện hệ thống"
        onChange={() => {}}
        fullWidth
      />
    );

    const [trackClasses] = extractTagClasses(
      html,
      /<div[^>]*role="tablist"[^>]*class="([^"]*)"/g
    );
    expect(trackClasses).toBeDefined();
    const trackTokens = trackClasses.split(/\s+/);
    expect(trackTokens).toContain('liquid-glass-segmented-track');
    expect(trackTokens).toContain('flex');
    expect(trackTokens).toContain('w-full');
    expect(trackTokens).not.toContain('w-fit');

    const tabClassLists = extractTagClasses(
      html,
      /<button[^>]*role="tab"[^>]*class="([^"]*)"/g
    );
    expect(tabClassLists).toHaveLength(SAMPLE_ITEMS.length);
    for (const classes of tabClassLists) {
      const tokens = classes.split(/\s+/);
      expect(tokens).toContain('flex-1');
      expect(tokens).toContain('justify-center');
    }
  });
});

describe('mobile segmented scroll geometry', () => {
  it('does not scroll when the active tab is fully visible', () => {
    expect(segmentedScrollTarget(25, 80, 10, 240, 0, 420)).toBeNull();
  });
  it('centers a clipped tab without overflowing its horizontal owner', () => {
    expect(segmentedScrollTarget(200, 90, 10, 240, 0, 420)).toBe(115);
    expect(segmentedScrollTarget(360, 90, 10, 240, 0, 420)).toBe(180);
    expect(segmentedScrollTarget(-20, 90, 10, 240, 50, 420)).toBe(0);
  });
});

describe('settings navigation and count read path', () => {
  it('uses only the shared segmented owner and count-only queries instead of reading the PO list', () => {
    const source = fs.readFileSync(new URL('../../features/settings/SettingsPage.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/scrollIntoView\??\.?(?:\(|\?)/);
    expect(source).toContain('dataService.getWorkspaceCountsFast()');
    expect(source).not.toContain('poService.getAllPOs()');
    expect(source).not.toContain('dataService.getWorkspaceSummary()');
  });
});

describe('physical illumination palette override',()=>{
  it('uses literal light track/pill and no dark-mode label override',()=>{
    const html=renderToStaticMarkup(<SegmentedNavigation items={SAMPLE_ITEMS} activeId="light" label="Camera fill" onChange={()=>{}} fullWidth forceLight/>);
    expect(html).toContain('bg-[#e9e9ed]');
    expect(html).toContain('camera-physical-white');
    expect(html).not.toContain('liquid-lens-pill-active');
    expect(html).not.toContain('dark:text-white');
    expect(html).toContain('text-[#0066cc]');
  });
});
