import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GeminiKeyItem } from '@/services/geminiKeyPool';
import {
  applyVietnameseSpokenPunctuation,
  deduplicateTranscriptChunk,
  flushPendingTranscript,
  formatVoiceElapsed,
  getEligibleAudioCredentials,
  hasEligibleAudioCredential,
  isAudioClipSilent,
  normalizeVietnameseForOverlap,
  pickBestAlternative,
} from './useVoiceDictation';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('useVoiceDictation Vietnamese-first engine, encrypted key pool & flush-on-stop', () => {
  it('preserves natural Vietnamese words containing chấm/phẩy while converting explicit commands', () => {
    expect(applyVietnameseSpokenPunctuation('mua thêm nước chấm và chấm công tháng 12', 'vi-VN')).toBe(
      'Mua thêm nước chấm và chấm công tháng 12'
    );
    expect(applyVietnameseSpokenPunctuation('giao hàng dấu phẩy kiểm tra PO dấu chấm', 'vi-VN')).toBe(
      'Giao hàng, kiểm tra PO.'
    );
    expect(
      applyVietnameseSpokenPunctuation('đã giao chưa dấu chấm hỏi xuống dòng kiểm tra kho dấu chấm than', 'vi-VN')
    ).toBe('Đã giao chưa?\nKiểm tra kho!');
    expect(
      applyVietnameseSpokenPunctuation('ghi chú dấu hai chấm giao sáng dòng mới nhận đủ', 'vi-VN')
    ).toBe('Ghi chú: giao sáng\nNhận đủ');
  });

  it('does not split prices, decimals, domains or URLs during punctuation normalization', () => {
    expect(applyVietnameseSpokenPunctuation('giá 36.900 đ tại https://example.com/po?a=1', 'vi-VN'))
      .toBe('Giá 36.900 đ tại https://example.com/po?a=1');
    expect(applyVietnameseSpokenPunctuation('https://example.com', 'vi-VN')).toBe('https://example.com');
  });

  it('normalizes Vietnamese diacritics and đ/Đ cleanly for overlap matching', () => {
    expect(normalizeVietnameseForOverlap('Đơn hàng nước chấm, PO-01!')).toBe('don hang nuoc cham po 01');
    expect(normalizeVietnameseForOverlap('đặt hàng ngày mai.')).toBe('dat hang ngay mai');
  });

  it('deduplicates repeated, overlapping, and diacritic-revised Vietnamese recognition chunks without garbling', () => {
    expect(deduplicateTranscriptChunk('giao hàng ngày mai', 'giao hàng ngày mai')).toBe('');
    expect(deduplicateTranscriptChunk('đơn hàng giao hàng ngày mai', 'ngày mai')).toBe('');
    expect(deduplicateTranscriptChunk('giao hàng ngày mai', 'ngày mai lúc 8 giờ')).toBe('lúc 8 giờ');
    expect(deduplicateTranscriptChunk('kiểm tra kho', 'giao đủ 20 thùng')).toBe('giao đủ 20 thùng');

    // Diacritic revision overlap: "nước châm" revised to "nước chấm" must NOT duplicate
    expect(deduplicateTranscriptChunk('kiểm tra nước châm', 'nước chấm chiều nay')).toBe('chiều nay');
    expect(deduplicateTranscriptChunk('Giao hàng ngày mai.', 'giao hang ngay mai luc 8 gio')).toBe(
      'luc 8 gio'
    );
    expect(deduplicateTranscriptChunk('Đặt hàng DC01', 'đặt hàng dc01')).toBe('');
  });

  it('always prioritizes result[0] (top beam-search hypothesis) and falls back only when result[0] is empty', () => {
    const standardResult = {
      isFinal: true,
      length: 3,
      0: { transcript: 'nước chấm', confidence: 0 },
      1: { transcript: 'nước chậm', confidence: 0.94 },
      2: { transcript: 'nước châm', confidence: 0.52 },
    };
    expect(pickBestAlternative(standardResult)).toBe('nước chấm');

    const emptyPrimaryResult = {
      isFinal: true,
      length: 2,
      0: { transcript: '   ', confidence: 0.9 },
      1: { transcript: 'kiểm tra kho', confidence: 0.8 },
    };
    expect(pickBestAlternative(emptyPrimaryResult)).toBe('kiểm tra kho');
  });

  it('selects only active audio-capable credentials from encrypted key pool and excludes non-audio/invalid keys', () => {
    const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
    const mockPool: GeminiKeyItem[] = [
      {
        id: 'k-claude',
        name: 'Claude (no audio)',
        key: ['sk-ant', 'api03', 'test-fixture'].join('-'),
        provider: 'anthropic',
        isActive: true,
        status: 'active',
      },
      {
        id: 'k-groq',
        name: 'Groq Fast Audio',
        key: ['gsk', 'test', 'fixture', 'audio'].join('_'),
        provider: 'groq',
        isActive: true,
        status: 'active',
        latencyMs: 120,
      },
      {
        id: 'k-openai-invalid',
        name: 'Invalid OpenAI',
        key: ['sk-proj', 'invalid', 'fixture'].join('-'),
        provider: 'openai',
        isActive: true,
        status: 'invalid',
      },
      {
        id: 'k-gemini-inactive',
        name: 'Disabled Gemini',
        key: ['AIza', 'SyDisabled', 'Fixture01'].join(''),
        provider: 'gemini',
        isActive: false,
        status: 'active',
      },
      {
        id: 'k-gemini-masked',
        name: 'Masked Gemini',
        key: ['AIza', 'Sy••••••1234'].join(''),
        provider: 'gemini',
        isActive: true,
        status: 'active',
      },
      {
        id: 'k-gemini-active',
        name: 'Gemini Backup',
        key: ['AIza', 'SyValidAudio', 'Fixture02'].join(''),
        provider: 'gemini',
        isActive: true,
        status: 'active',
        latencyMs: 320,
      },
    ];

    const eligible = getEligibleAudioCredentials(mockPool, nowMs);
    expect(eligible.map((c) => c.provider)).toEqual(['groq', 'gemini']);
    expect(hasEligibleAudioCredential(mockPool, nowMs)).toBe(true);
    expect(hasEligibleAudioCredential([mockPool[0], mockPool[2], mockPool[3]], nowMs)).toBe(false);
  });

  it('detects pure-silence audio clips cleanly using RMS peak and speech frame counts', () => {
    expect(isAudioClipSilent(0.002, 0)).toBe(true);
    expect(isAudioClipSilent(0.011, 1)).toBe(true);
    expect(isAudioClipSilent(0.05, 1)).toBe(false);
    expect(isAudioClipSilent(0.01, 4)).toBe(false);
  });

  it('formats elapsed recording timer cleanly as MM:SS', () => {
    expect(formatVoiceElapsed(0)).toBe('00:00');
    expect(formatVoiceElapsed(12)).toBe('00:12');
    expect(formatVoiceElapsed(125)).toBe('02:05');
  });

  it('flushes uncommitted interim words cleanly on explicit stop without duplicating committed text', () => {
    expect(flushPendingTranscript('kiểm tra nước chấm chiều nay', '', 'vi-VN')).toBe(
      'Kiểm tra nước chấm chiều nay'
    );
    expect(
      flushPendingTranscript('giao hàng ngày mai lúc 8 giờ dấu chấm', 'Giao hàng ngày mai', 'vi-VN')
    ).toBe('Lúc 8 giờ.');
    expect(flushPendingTranscript('nước chấm chiều nay', 'Kiểm tra nước châm', 'vi-VN')).toBe(
      'Chiều nay'
    );
    expect(flushPendingTranscript('giao hàng ngày mai', 'Giao hàng ngày mai', 'vi-VN')).toBe('');
  });

  it('enforces encrypted key pool, maxAlternatives=1, 64kbps audio, sessionEpoch, and zero cleartext localStorage reads', () => {
    const hookSource = fs.readFileSync(path.resolve(__dirname, './useVoiceDictation.ts'), 'utf8');
    expect(hookSource).not.toContain('readStoredGeminiKeys');
    expect(hookSource).not.toContain("localStorage.getItem('fm_ai_keys')");
    expect(hookSource).not.toContain("localStorage.getItem('fm_ai_key')");
    expect(hookSource).toContain('getGeminiKeysPool()');
    expect(hookSource).toContain('selectEligibleCredentials(pool, { requireAudio: true');
    expect(hookSource).toContain('recognition.maxAlternatives = 1');
    expect(hookSource).toContain('audioBitsPerSecond: 64000');
    expect(hookSource).toContain('sessionEpochRef');
    expect(hookSource).toContain('committedResultsRef');
    expect(hookSource).toContain('flushUncommittedInterim(activeLangRef.current)');
  });
});
