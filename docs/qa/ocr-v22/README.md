# Local Vietnamese isolated-word OCR: v22 benchmark (2026-12-31)

The v21 fixture PNGs and boxes are unchanged. The new minimal-pair fixture is synthetic, drawn in DejaVu Sans, DejaVu Serif and Liberation Sans at 14–20 px with varied contrast. It includes genuine Hộp, Họp, Hợp, Hóp, hộp, họp, and other different Vietnamese marks, as well as numerical/identifier negative controls. No customer image or AI service was used.

The harness uses Tesseract.js 7 with the same local fast vie+eng model assets documented in [v21](../ocr-v21/README.md). It selects regions from detected OCR boxes, not reference boxes. Ground truth is used only to calculate metrics and audit the observed before/after text. The page scan remains unchanged; eligible small isolated Latin-script words are reread as a single line using two bounded native-pixel transforms (4× grayscale and 3.5× grayscale with 115% contrast). Correction requires both rereads to agree on a diacritic variant, high confidence and measured box alignment. No static word dictionary or numeric substitutions are applied.

Official Tesseract documentation describes using a segmentation mode appropriate to small image regions: https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html

| Fixture | Regions recognized (v21 → v22) | Exact regions | CER | WER | Added short-word pass |
|---|---:|---:|---:|---:|---:|
| Dense bright UI | 98/98 → 98/98 | 66 → 73 | 46/1309 → 39/1309 (3.51% → 2.98%) | 33/297 → 26/297 (11.11% → 8.75%) | 420 ms / 10 regions |
| Faint paragraph/sidebar | 44/44 → 44/44 | 25 → 25 | 41/1507 (2.72%) unchanged | 24/352 (6.82%) unchanged | 0 ms / 0 regions |
| Three large lines | 3/3 → 3/3 | 3 → 3 | 0% unchanged | 0% unchanged | 0 ms / 0 regions |
| Mixed-font minimal pairs | 40/43 → 40/43 | 32 → 36 | 15/139 → 11/139 (10.79% → 7.91%) | 11/44 → 7/44 (25% → 15.91%) | 1,371 ms / 32 regions |

No previously exact reference region became incorrect and no word center was outside the labeled regions in these runs. In the dense fixture all 10 table cells labeled **Hộp** have correct diacritics after the change (9 exact and one existing period retained). Genuine Họp/Hợp/Hóp/họp/hộp readings in the other fixture remain unchanged when detected and correctly read; an erroneous Hop was corrected to Họp. The method does not repair every accent, missing region, currency symbol or punctuation mark. The reported zero regressions is specific to these synthetic fixtures.

Measured first-pass / faint-tile time was 2,522 / 7,004 ms (dense), 1,805 / 5,829 ms (paragraph), 719 / 0 ms (simple), 1,609 / 2,988 ms (minimal pairs). These are local WASM timings with existing assets, not cold-network or production browser timing; results vary with device and CPU load. Low-power mode and ordinary non-isolated text are unaffected by the additional quality pass.

From client/ with the optional canvas package and local language assets described in v21:

```sh
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts dense
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts paragraph
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts simple
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts minimal-pairs
```

The harness now reports `before` (v21 tile result), `final` (v22), `repairs` (both crop readings), and `newWrong` (prior exact regions that became wrong). Set `OCR_BENCH_DISABLE_SHORT_WORDS=1` to reproduce the v21 quality pass alone; previously logged v21 results remain under their original directory. The JSON files here preserve the observed v21/v22 regional predictions and all considered short-word candidates. These benchmarks verify engine/helpers, not browser rendering; runtime confirmation is separate.
