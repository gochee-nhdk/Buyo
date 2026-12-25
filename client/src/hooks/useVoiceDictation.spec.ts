import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyVietnameseSpokenPunctuation,
  deduplicateTranscriptChunk,
  flushPendingTranscript,
  formatVoiceElapsed,
  pickBestAlternative,
} from './useVoiceDictation';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('useVoiceDictation helpers & flush-on-stop', () => {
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

  it('deduplicates repeated and overlapping suffix-prefix recognition chunks', () => {
    expect(deduplicateTranscriptChunk('giao hàng ngày mai', 'giao hàng ngày mai')).toBe('');
    expect(deduplicateTranscriptChunk('đơn hàng giao hàng ngày mai', 'ngày mai')).toBe('');
    expect(deduplicateTranscriptChunk('giao hàng ngày mai', 'ngày mai lúc 8 giờ')).toBe('lúc 8 giờ');
    expect(deduplicateTranscriptChunk('kiểm tra kho', 'giao đủ 20 thùng')).toBe('giao đủ 20 thùng');
  });

  it('picks the highest-confidence non-empty alternative', () => {
    const result = {
      isFinal: true,
      length: 3,
      0: { transcript: 'nước châm', confidence: 0.61 },
      1: { transcript: 'nước chấm', confidence: 0.94 },
      2: { transcript: 'nước chậm', confidence: 0.52 },
    };
    expect(pickBestAlternative(result)).toBe('nước chấm');
  });

  it('formats elapsed recording timer cleanly as MM:SS', () => {
    expect(formatVoiceElapsed(0)).toBe('00:00');
    expect(formatVoiceElapsed(12)).toBe('00:12');
    expect(formatVoiceElapsed(125)).toBe('02:05');
  });

  it('flushes uncommitted interim words cleanly on stop without duplicating committed text', () => {
    expect(flushPendingTranscript('kiểm tra nước chấm chiều nay', '', 'vi-VN')).toBe(
      'Kiểm tra nước chấm chiều nay'
    );
    expect(
      flushPendingTranscript('giao hàng ngày mai lúc 8 giờ dấu chấm', 'Giao hàng ngày mai', 'vi-VN')
    ).toBe('Lúc 8 giờ.');
    expect(flushPendingTranscript('giao hàng ngày mai', 'Giao hàng ngày mai', 'vi-VN')).toBe('');

    const hookSource = fs.readFileSync(path.resolve(__dirname, './useVoiceDictation.ts'), 'utf8');
    expect(hookSource).toContain('flushUncommittedInterim(activeLangRef.current)');
    expect(hookSource).toContain('recognition.maxAlternatives = 3');
    expect(hookSource).toContain('audioBitsPerSecond: 24000');
  });
});
