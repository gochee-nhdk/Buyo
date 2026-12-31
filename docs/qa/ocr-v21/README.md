# Local Vietnamese OCR accuracy benchmark, 2026-12-31

All PNGs and ground truth boxes in this directory are synthetic, not customer screenshots. The harness exercises Tesseract.js WASM and the actual Buyo line extraction, tile selection, coordinate remapping, and merge helpers. It does not call AI providers or send images off-device. It is not a browser/UI or physical-device benchmark.

| Fixture | Ground truth regions | Recognized regions before / after | Exact regions before / after | CER before / after | WER before / after |
|---|---:|---:|---:|---:|---:|
| Dense bright UI | 98 | 57 / 98 | 44 / 66 | 43.85% / 3.51% | 48.15% / 11.11% |
| Faint paragraph/sidebar | 44 | 24 / 44 | 15 / 25 | 69.48% / 2.72% | 69.32% / 6.82% |
| Three large lines | 3 | 3 / 3 | 3 / 3 | 0% / 0% | 0% / 0% |

A region counts as recognized if at least one OCR word center appears in its ground truth box (5 px tolerance). An exact region matches NFC-normalized case, punctuation and accents, with whitespace normalized. CER/WER use per-region Levenshtein edit distances divided by reference character/word counts. Words outside labeled regions are counted separately; none in these three runs. Dense price clipping 7.500 → 17.500 was recovered using measured, matching currency and glyph geometry; currency-symbol and accent errors remain.

The final logged local runs used available language packs (not network-cold): first pass dense 2,480 ms plus 10,662 ms for 5 tiles, paragraph 1,526 ms plus 7,417 ms for 4 tiles, simple 1,022 ms with no tiles. An earlier independent run recorded 2,854 ms + 6,075 ms for dense. Expect machine and load variation. The browser production baseline on PR #37 recognized 57 OCR lines in 3,551 ms for dense. OCR lines and reference regions are different metrics. No comparison with Zalo can be inferred.

## Reproduce locally (optional; outside normal CI)

Use the workspace's pinned Tesseract.js and tsx. The harness additionally uses the optional test-only Node canvas package `@napi-rs/canvas` 1.2.1. Use an isolated checkout and install this package without changing the lockfile. Supply local gzip language packs; the benchmark does not fetch them. Check SHA-256 of the uncompressed packs: eng `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`; vie `79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1`.

From `client/`:

```sh
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts dense
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts paragraph
OCR_BENCH_LANG_PATH=/path/to/local/traineddata node --import tsx scripts/bench-ocr-quality.mts simple
```

The matching `*-result.json` files capture exact observed outputs; optionally set `OCR_BENCH_OUTPUT` to write a new result elsewhere. The runtime still requires browser testing for progressive rendering, timeout, cache, and low-power behavior.

## Production UAT after PR #38

On 2026-12-31 the same persisted `dense.png` was reopened in the QA browser on production build `2288e2f2017e`. Recognized overlay lines increased from 57 to 99. All 12 dates and all 12 gray timestamp labels appeared (one still contained an accent error); all ten numeric quantities and all ten numeric price values matched their source values, including recovery of 17.500. The currency glyph and some Vietnamese diacritics still differed. In the unit column, 2/10 entries exactly matched "Hộp" (3/10 ignoring trailing punctuation); the other seven contained accent or spelling errors. The reported OCR completion time was 6,418 ms; cached close/reopen displayed 99 lines within approximately 283 ms of the click. These are browser observations, not the local harness CER/WER metrics. A second synthetic paragraph upload was refused by the QA browser's IndexedDB quota; all nine prior images remained after reload.
