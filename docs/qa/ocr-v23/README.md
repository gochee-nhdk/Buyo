# Local OCR: dark, blurred, printed and handwriting-style bilingual images

These four locally generated fixture PNGs are synthetic, 1160×760 pixels, with 12 Vietnamese/English reference lines each (315 NFC characters, 63 whitespace-delimited words). The dark fixture contains dim gray strokes against navy gray; blur uses a simulated uneven paper illumination gradient and Gaussian blur (radius 1.1); printed uses Carlito normal type; hand uses the Caveat handwriting-style font and mild Gaussian blur (radius 0.4). The last is **not genuine pen handwriting**. No customer images or remote AI were used.

The benchmark uses the existing Tesseract.js WASM fast vie+eng language packs and actual line extraction, local background normalization, coverage and consensus merge helpers. The v22 baseline is the actual primary filter and scale; these fixtures fall below its 1400px quality sweep threshold. The v23 pass keeps original recognized words, only adds jointly observed words in matched spatial regions, and reports potential missing bands/contradictory readings. Ground truth is never used for selection or recognition. CER and WER are region-wise Levenshtein distances; recall here means any recognized word center inside the corresponding reference region, not exact transcription.

| Fixture | Detected regions | Exact regions | CER (v22 → v23) | WER (v22 → v23) | Primary / extra recognition |
|---|---:|---:|---:|---:|---:|
| Dark text | 9 → 12/12 | 4 → 8 | 30.48% → 1.59% | 36.51% → 6.35% | 1,300 / 2,607 ms |
| Blur + uneven light | 0 → 12/12 | 0 → 8 | 100% → 6.03% | 100% → 7.94% | 1,164 / 2,421 ms |
| Handwriting-style font | 12 → 12/12 | 2 → 2 | 18.73% unchanged | 47.62% unchanged | 1,639 / 3,322 ms |
| Clear printed text | 12 → 12/12 | 9 → 9 | 0.95% unchanged | 4.76% unchanged | 1,499 / 0 ms |

All four runs had zero previously exact regions become wrong and zero word centers outside labeled regions. Two conflicting words were flagged in the dark fixture; the blur result retains one potential uncovered band. Handwriting-style recognition remained poor, with 16 low-confidence words and 5 disagreements. These are heuristic flags, not calibrated probabilities or guarantees. Some punctuation, letters, and numeric/identifier readings remain wrong: verify against the source image. The algorithm never chooses a conflicting number over the original merely from confidence.

Official Tesseract docs [state that its engine is primarily for printed text](https://tesseract-ocr.github.io/tessdoc/FAQ.html#can-i-use-tesseract-for-handwriting-recognition). An experimental tessdata_best 4.1.0 vie+eng pair (~25 MB compressed) failed to run in the current WASM with a missing DotProductSSEE function; no alternative model or dependency is shipped. Genuine handwritten Vietnamese/English, severe blur, skew and arbitrary photos remain unverified. The inspector allows an explicit optional image-AI request even when local OCR returns no text; doing so requires the user to choose that action.

The fixtures are generated locally rather than committed as opaque binaries. The generator reproduced all four original PNGs and ground truths byte-for-byte in the benchmark environment. See the separate [real handwriting holdout](handwriting-holdout.md) for why the candidate neural model is not released.

From the repository root, install Pillow 13.0.0 and use regular Carlito and Caveat TTF font files (no fonts included):

```sh
python -m pip install Pillow==13.0.0
python docs/qa/ocr-v23/generate-fixtures.py --carlito /path/to/Carlito_400Regular.ttf --caveat /path/to/Caveat_400Regular.ttf
```

Exact benchmark fonts SHA-256: Carlito `ca019755404c45627a8566915df99068949dc32ee2bce48d6aeee7542d2a0a89`, Caveat `271ee7c4a60b1be2ba13a66990e7475c76c982ac6e906c9db25139976282f6b8`. Different fonts/renderers can alter results. PNG output is ignored by Git. Then reproduce from client/ with the optional Node canvas package and local language files specified in [v21 QA](../ocr-v21/README.md):

```sh
for f in dark blur hand printed; do
  OCR_BENCH_LANG_PATH=/path/to/local/models OCR_BENCH_OUTPUT="/tmp/$f.json" node --import tsx scripts/bench-ocr-adaptive.mts "$f"
done
```

The JSON files preserve measured predictions, timings and flags. Timing excludes initial model download and browser UI; browser/physical device confirmation is separate.
