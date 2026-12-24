import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SegmentedNavigation } from './SegmentedNavigation';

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
  it('enforces inline-flex w-fit max-w-full self-start by default so flex-col/grid parents never stretch the track', () => {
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
    expect(trackTokens).toContain('w-fit');
    expect(trackTokens).toContain('max-w-full');
    expect(trackTokens).toContain('self-start');
    expect(trackTokens).not.toContain('w-full');

    const tabClassLists = extractTagClasses(
      html,
      /<button[^>]*role="tab"[^>]*class="([^"]*)"/g
    );
    expect(tabClassLists).toHaveLength(SAMPLE_ITEMS.length);
    for (const classes of tabClassLists) {
      const tokens = classes.split(/\s+/);
      expect(tokens).not.toContain('flex-1');
    }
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
