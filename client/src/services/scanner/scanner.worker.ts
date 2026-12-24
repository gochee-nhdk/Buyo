import { runScanPipelineSync } from './imageProcessor';
import type { Quad, ScanAdjustments, ScanFilterId, ScanRotation } from '@/types/scanner';

interface WorkerRequest {
  jobId: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  quad: Quad;
  filter: ScanFilterId;
  rotation: ScanRotation;
  adjustments: ScanAdjustments;
  maxEdge: number;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const rgba = new Uint8ClampedArray(req.buffer);
    const result = runScanPipelineSync({
      rgba,
      width: req.width,
      height: req.height,
      quad: req.quad,
      filter: req.filter,
      rotation: req.rotation,
      adjustments: req.adjustments,
      maxEdge: req.maxEdge,
    });
    const outBuffer = result.data.buffer;
    (self as unknown as Worker).postMessage(
      {
        jobId: req.jobId,
        buffer: outBuffer,
        width: result.width,
        height: result.height,
      },
      [outBuffer]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      jobId: req.jobId,
      error: err instanceof Error ? err.message : 'Worker processing failed',
    });
  }
};
