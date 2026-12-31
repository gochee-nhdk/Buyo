# OCR research holdout: real printed and handwritten lines (not released)

A separate research run evaluated an alternative Vietnamese ONNX line recognizer against the existing Tesseract `vie+eng` engine. Neither this model nor its assets are included in Buyo. We deliberately tested fixed, manually transcribed line crops, not end-to-end detection. No user data or provider requests were used. The small samples are not representative of all handwriting.

Candidate: [PP-OCRv5 mobile Vietnamese synthetic recognizer](https://huggingface.co/dekthedev/PP-OCRv5-mobile-rec-vi-synth-RK3588), revision `6bf8e49a3e20eefc3b1f719b49038d22cba57706`; model card declares Apache-2.0, but complete upstream training/redistribution provenance needs review. Runtime on Node WASM, 1 thread; browser/iOS compatibility remains unverified. The current worker cannot directly swap in this model: it expects different channel ordering, padding, width and class geometry.

| Holdout | Line count | CER existing | CER candidate | Whole-line exact existing / candidate |
|---|---:|---:|---:|---:|
| Real printed Vietnamese administrative records | 12 | 0.86% | 0% | 8 / 12 |
| Vietnamese mixed printed/handwritten numbers/date lines | 4 | 13.19% | 8.79% | 0 / 0 |
| Mostly historical English pen handwriting | 18 | 74.13% | 59.35% | 0 / 0 |
| Modern English handwriting (one manuscript group) | 32 | 29.86% | 30.43% | 0 / 0 |

Vietnamese sample: three independent scans in public-domain government documents from [nrl-ai/vn-ocr-documents-eval](https://huggingface.co/datasets/nrl-ai/vn-ocr-documents-eval), CC0. English sample: [CATMuS/modern](https://huggingface.co/datasets/CATMuS/modern), CC BY 4.0, published test rows; deterministic document-diverse historical/digit-bearing sample and all 32 lines of its modern English group. Ground truth was not used for recognition. Restricted/noncommercial and gated Vietnamese datasets were not used. No document images are redistributed.

The exact digit sequence was retained by both in all eight numeric printed Vietnamese lines. In mixed handwritten Vietnamese lines, complete digit sequences were correct 0/4 (existing) vs 1/4 (candidate); modern English handwritten numeric sequences were 1/8 vs 0/8. Applying the same border-mask preprocessing to both engines in the historical English sample did not make digit recognition reliable. Modern English CER actually worsened.

**Decision:** do not turn on the candidate as default or automatically override business numbers/identifiers. It is promising only for an additional printed-Vietnamese line rescan. Future gates: exact pinned assets and input/output validation, independent licensed multi-writer bilingual holdout, real text detection and geometry, reliable uncertainty, strict numeric conflict policy, device RAM/latency/cancellation, Safari and Android runtime. Users must verify ambiguous OCR against the original image.
