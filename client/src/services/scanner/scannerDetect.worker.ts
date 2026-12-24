import type { Quad } from '@/types/scanner';
import { detectDocumentQuad, type EdgeDetectionResult } from './edgeDetector';
import { computeSharpnessScore, extractCompactGrayscale } from './sharpnessEngine';

export interface DetectWorkerRequest {
  jobId: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  prevQuad: Quad | null;
  computeStabilityInputs: boolean;
}

export interface DetectWorkerResponse {
  jobId: number;
  result: EdgeDetectionResult;
  sharpness?: number;
  grayBuffer?: ArrayBuffer;
  error?: string;
}

self.onmessage = (event: MessageEvent<DetectWorkerRequest>) => {
  const req = event.data;
  try {
    const rgba = new Uint8ClampedArray(req.buffer);
    const result = detectDocumentQuad(rgba, req.width, req.height, req.prevQuad);

    if (req.computeStabilityInputs) {
      const gray = extractCompactGrayscale(rgba, req.width, req.height, 96);
      const sharpness = computeSharpnessScore(rgba, req.width, req.height);
      const grayBuffer = gray.buffer as ArrayBuffer;
      const payload: DetectWorkerResponse = {
        jobId: req.jobId,
        result,
        sharpness,
        grayBuffer,
      };
      (self as unknown as Worker).postMessage(payload, [grayBuffer]);
      return;
    }

    const payload: DetectWorkerResponse = {
      jobId: req.jobId,
      result,
    };
    (self as unknown as Worker).postMessage(payload);
  } catch (err) {
    const payload: DetectWorkerResponse = {
      jobId: req.jobId,
      result: { quad: null, detected: false, confidence: 0 },
      error: err instanceof Error ? err.message : 'Live detection worker failed',
    };
    (self as unknown as Worker).postMessage(payload);
  }
};
