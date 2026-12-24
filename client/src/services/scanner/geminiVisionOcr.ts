import { getActiveGeminiKeys, getStoredGeminiKey } from '@/services/geminiKeyPool';
import {
  FALLBACK_STABLE_FLASH_MODELS,
  buildGeminiGenerationConfig,
  getGeminiGenerateContentEndpoints,
} from '@/services/geminiModelRegistry';

export interface GeminiVisionOcrResult {
  text: string;
  model: string;
}

const OCR_SYSTEM_PROMPT = [
  'Bạn là công cụ OCR chuyên dụng cho chứng từ mua hàng Việt Nam (HĐMB, Báo giá, ĐNTT, Hóa đơn, biên bản giao nhận).',
  'Hãy trích xuất TOÀN BỘ văn bản tiếng Việt chính xác 100%, giữ nguyên dấu thanh, số tiền, mã hàng, ngày tháng và chữ viết tay.',
  'Nếu trang có bảng biểu (danh sách sản phẩm, đơn giá, thành tiền), trình bày lại bằng bảng Markdown chuẩn.',
  'Không thêm lời giải thích, không bịa nội dung không có trong ảnh. Chỉ trả về nội dung văn bản đã trích xuất.',
].join('\n');

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('Không thể đọc ảnh để gửi OCR AI'));
    reader.readAsDataURL(blob);
  });
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('AI OCR aborted', 'AbortError');
  }
  const err = new Error('AI OCR aborted');
  err.name = 'AbortError';
  return err;
}

export function hasScannerGeminiOcrKey(): boolean {
  if (getActiveGeminiKeys().length > 0) return true;
  return getStoredGeminiKey().length > 0;
}

/**
 * Extracts Vietnamese text & Markdown tables from a scanned document page using Buyo's
 * Gemini API Key Pool (zero plaintext key storage or logging, 100% AbortSignal-cancellable).
 */
export async function extractScannerPageWithGeminiVision(
  blob: Blob,
  options?: { signal?: AbortSignal }
): Promise<GeminiVisionOcrResult> {
  const signal = options?.signal;
  if (signal?.aborted) throw createAbortError();

  const poolKeys = getActiveGeminiKeys().map((k) => k.key.trim()).filter(Boolean);
  const fallbackKey = getStoredGeminiKey().trim();
  const keys = poolKeys.length > 0 ? poolKeys : fallbackKey ? [fallbackKey] : [];

  if (keys.length === 0) {
    throw new Error('Thêm Gemini API Key trong Cài đặt để bật OCR bảng biểu bằng AI');
  }

  const base64Data = await blobToBase64(blob);
  if (signal?.aborted) throw createAbortError();

  const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  let lastError = 'Không thể trích xuất văn bản bằng Gemini Vision.';

  for (const apiKey of keys) {
    const endpoints = getGeminiGenerateContentEndpoints(apiKey);
    for (const model of FALLBACK_STABLE_FLASH_MODELS) {
      if (signal?.aborted) throw createAbortError();
      const generationConfig = buildGeminiGenerationConfig(model, {
        temperature: 0.1,
        maxOutputTokens: 4096,
        thinkingLevel: 'minimal',
      });

      const payload = {
        systemInstruction: { parts: [{ text: OCR_SYSTEM_PROMPT }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: 'Trích xuất toàn bộ nội dung văn bản và bảng biểu từ trang tài liệu này.' },
              { inlineData: { mimeType, data: base64Data } },
            ],
          },
        ],
        generationConfig,
      };

      for (const buildEndpoint of endpoints) {
        if (signal?.aborted) throw createAbortError();
        try {
          const response = await fetch(buildEndpoint(model), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify(payload),
            signal,
          });

          if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
              lastError = 'Gemini API Key không hợp lệ hoặc chưa được cấp quyền.';
              break;
            }
            if (response.status === 429) {
              lastError = 'Gemini API Key tạm hết hạn mức (429).';
              break;
            }
            lastError = `Lỗi Gemini Vision (HTTP ${response.status}).`;
            continue;
          }

          const data = (await response.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
          };
          const parts = data?.candidates?.[0]?.content?.parts || [];
          const text = parts
            .filter((p) => typeof p.text === 'string' && !p.thought)
            .map((p) => p.text || '')
            .join('')
            .trim();

          return { text, model };
        } catch (err) {
          if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
            throw createAbortError();
          }
          lastError = err instanceof Error ? err.message : lastError;
        }
      }
    }
  }

  throw new Error(lastError);
}
