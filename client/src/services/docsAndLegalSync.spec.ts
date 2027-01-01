import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const clientDir = path.resolve(import.meta.dirname, '..', '..');
const repoRoot = path.resolve(clientDir, '..');

function readRepoFile(...segments: string[]): string {
  return fs.readFileSync(path.join(repoRoot, ...segments), 'utf8');
}

function extractMajorVersion(versionRange: string | undefined): number {
  const match = String(versionRange || '').match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

describe('Real-Time Documentation & Legal Synchronization Gate', () => {
  const clientPkg = JSON.parse(readRepoFile('client', 'package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const readme = readRepoFile('README.md');
  const userGuide = readRepoFile('HUONG_DAN_SU_DUNG.md');
  const securityMd = readRepoFile('SECURITY.md');
  const contributingMd = readRepoFile('CONTRIBUTING.md');
  const agentsMd = readRepoFile('AGENTS.md');
  const shieldTab = readRepoFile('client', 'src', 'features', 'settings', 'components', 'ShieldTab.tsx');

  it('keeps README.md tech stack synchronized with client/package.json and free of removed features', () => {
    const reactMajor = extractMajorVersion(clientPkg.dependencies?.react);
    const tsMajor = extractMajorVersion(clientPkg.devDependencies?.typescript);
    const viteMajor = extractMajorVersion(clientPkg.devDependencies?.vite);

    expect(reactMajor).toBeGreaterThanOrEqual(19);
    expect(tsMajor).toBeGreaterThanOrEqual(7);
    expect(viteMajor).toBeGreaterThanOrEqual(8);

    expect(readme).toContain(`React ${reactMajor}`);
    expect(readme).toContain(`TypeScript ${tsMajor}`);
    expect(readme).toContain(`Vite ${viteMajor}`);

    // Block stale major versions
    expect(readme).not.toMatch(/\bReact 18\b/);
    expect(readme).not.toMatch(/\bTypeScript 5\b/);
    expect(readme).not.toMatch(/\bVite 6\b/);

    // Block removed features
    expect(readme).not.toMatch(/Snipping Tool|chụp cắt vùng màn hình|Picture-in-Picture|Tauri/i);

    // Require current core capabilities including Universal Multi-Provider AI
    expect(readme).toContain('Thư mục');
    expect(readme).toContain('Talk-to-Text');
    expect(readme).toContain('Gemini');
    expect(readme).toContain('OpenAI');
    expect(readme).toContain('Anthropic Claude');
    expect(readme).toContain('/api/ai/discover-key');
    expect(readme).not.toMatch(/[\u2013\u2014]/);
  });

  it('keeps HUONG_DAN_SU_DUNG.md synchronized with live UX and free of removed features or em/en-dashes', () => {
    expect(userGuide).toContain('Thư mục Dự án PO');
    expect(userGuide).toContain('Talk-to-Text');
    expect(userGuide).toContain('Chụp hình');
    expect(userGuide).toContain('Gemini 4 Helium');
    expect(userGuide).not.toMatch(/Snipping Tool|chụp cắt vùng màn hình|Picture-in-Picture/i);
    expect(userGuide).not.toMatch(/[\u2013\u2014]/);
  });

  it('keeps SECURITY.md aligned with verified serverless paths, hardware permissions, and po_folders scope', () => {
    expect(securityMd).not.toContain('client/api/_lib/http.js');
    expect(securityMd).toContain('api/ai/[action].js');
    expect(securityMd).toContain('api/notifications/[action].js');
    expect(securityMd).toContain('server/src/lib/http.js');
    expect(securityMd).toContain('Camera');
    expect(securityMd).toContain('Microphone');
    expect(securityMd).toContain('/api/ai/transcribe-audio');
    expect(securityMd).toContain('/api/ai/discover-key');
    expect(securityMd).toContain('validateCustomBaseUrl');
    expect(securityMd).toContain('po_folders');
    expect(securityMd).not.toMatch(/[\u2013\u2014]/);
  });

  it('keeps ShieldTab.tsx Privacy Policy and Terms of Service synchronized with zero copy/heading violations', () => {
    expect(shieldTab.match(/Cập nhật lần cuối: 01\/01\/2027/g)).toHaveLength(2);
    expect(shieldTab).toContain('Camera');
    expect(shieldTab).toContain('Microphone');
    expect(shieldTab).toContain('Talk-to-Text');
    expect(shieldTab).toContain('po_folders');
    expect(shieldTab).toContain('Thư mục Dự án PO');
    expect(shieldTab).toContain('Trách nhiệm kiểm chứng kết quả AI');

    // Zero em-dashes / en-dashes
    expect(shieldTab).not.toMatch(/[\u2013\u2014]/);

    // Zero parenthetical (...) inside h1-h4 headings
    const lines = shieldTab.split(/\r?\n/);
    const headingParenViolations: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (/<h[1-4]\b/i.test(lines[i])) {
        const block = lines
          .slice(i, Math.min(lines.length, i + 4))
          .join(' ')
          .replace(/\s+/g, ' ');
        const match = block.match(/<h([1-4])\b[^>]*>(.*?)<\/h\1>/i);
        if (match && /\([^)]+\)/.test(match[2])) {
          headingParenViolations.push(`line ${i + 1}: ${match[2].trim()}`);
        }
      }
    }
    expect(headingParenViolations).toEqual([]);
  });

  it('enforces the Real-Time Sync Gate in AGENTS.md and CONTRIBUTING.md', () => {
    expect(agentsMd).toContain('Mandatory Real-Time Docs & Legal Sync Rule');
    expect(agentsMd).toContain('ShieldTab.tsx');
    expect(contributingMd).toContain('Real-Time Release Sync Checklist');
    expect(contributingMd).toContain('ShieldTab.tsx');
    expect(contributingMd).not.toMatch(/[\u2013\u2014]/);
  });
});
