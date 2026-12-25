import { describe, it, expect } from 'vitest';
import {
  isImageFile,
  partitionImageSelection,
  partitionDocumentSelection,
  IMAGE_FILE_ACCEPT,
  DOCUMENT_FILE_ACCEPT,
} from './quickNoteMediaValidation';
import { applyVietnameseSpokenPunctuation } from '@/hooks/useVoiceDictation';

describe('Quick Note strict image vs document separation', () => {
  it('identifies image files by MIME type or extension', () => {
    expect(isImageFile({ name: 'photo.png', type: 'image/png' })).toBe(true);
    expect(isImageFile({ name: 'IMG_001.HEIC', type: '' })).toBe(true);
    expect(isImageFile({ name: 'banner.webp', type: 'image/webp' })).toBe(true);
    expect(isImageFile({ name: 'PO_2026.pdf', type: 'application/pdf' })).toBe(false);
    expect(isImageFile({ name: 'bang-gia.xlsx', type: '' })).toBe(false);
  });

  it('partitions image picker selection to accept only images and reject documents', () => {
    const res = partitionImageSelection([
      { name: 'a.jpg', type: 'image/jpeg' },
      { name: 'invoice.pdf', type: 'application/pdf' },
      { name: 'b.heic', type: '' },
      { name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    ]);
    expect(res.validImages.map((f) => f.name)).toEqual(['a.jpg', 'b.heic']);
    expect(res.rejectedNames).toEqual(['invoice.pdf', 'notes.docx']);
  });

  it('partitions document picker selection to reject images and keep documents', () => {
    const res = partitionDocumentSelection([
      { name: 'order.pdf', type: 'application/pdf' },
      { name: 'receipt.png', type: 'image/png' },
      { name: 'sheet.xlsx', type: '' },
      { name: 'snap.webp', type: '' },
    ]);
    expect(res.validDocuments.map((f) => f.name)).toEqual(['order.pdf', 'sheet.xlsx']);
    expect(res.rejectedImages).toEqual(['receipt.png', 'snap.webp']);
  });

  it('keeps IMAGE_FILE_ACCEPT and DOCUMENT_FILE_ACCEPT cleanly disjoint', () => {
    expect(IMAGE_FILE_ACCEPT).toContain('image/png');
    expect(IMAGE_FILE_ACCEPT).not.toContain('.pdf');
    expect(DOCUMENT_FILE_ACCEPT).toContain('.pdf');
    expect(DOCUMENT_FILE_ACCEPT).not.toContain('image/');
  });
});

describe('Vietnamese spoken punctuation normalization', () => {
  it('converts explicit spoken Vietnamese punctuation commands while preserving natural words', () => {
    expect(
      applyVietnameseSpokenPunctuation('Gửi báo giá dấu phẩy xác nhận giao hàng dấu chấm hỏi', 'vi-VN')
    ).toBe('Gửi báo giá, xác nhận giao hàng?');
    expect(
      applyVietnameseSpokenPunctuation('Mục một dấu hai chấm kiểm kho xuống dòng Mục ba dấu chấm', 'vi-VN')
    ).toBe('Mục một: kiểm kho\nMục ba.');
    expect(
      applyVietnameseSpokenPunctuation('mua thêm nước chấm và chấm công', 'vi-VN')
    ).toBe('Mua thêm nước chấm và chấm công');
  });

  it('does not alter English transcripts when language is en-US', () => {
    expect(applyVietnameseSpokenPunctuation('Check PO status today', 'en-US')).toBe(
      'Check PO status today'
    );
  });
});
