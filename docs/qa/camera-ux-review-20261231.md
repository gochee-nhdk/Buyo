# Camera / BuyoBooth UX regression, 2026-12-31

## Production baseline reproduced using isolated synthetic camera
- Dark appearance overrides literal white illumination and shutter: computed RGB(26,26,33) instead of RGB(255,255,255). The screen flash was dark for the same reason. Physical white now has its own invariant class.
- Desktop viewport 1280 px: toast center 751.01 px versus viewport center 640 px. The previous main-content geometry included the sidebar offset. Toast now uses symmetric safe-area insets.
- Icon-only confirmation/retake controls used padding instead of equal dimensions. Explicit square sizing preserves circle geometry.
- The fast review was capped at 1100 px / 650k pixels and displayed at large desktop sizes. New review starts fast, then upgrades from original captured frames with a bounded worker. Desktop maximum 2048 px / 2.4 MP; compact 1440 px / 1.45 MP. Final export is independent, only on confirmation; no invented detail.
- Horizontal choice rails use vertical wheel input only when horizontal movement is possible, preserve touch and native horizontal input, keep cards fully visible at rest and hide irrelevant shot counts during review.

## Verification boundaries
The browser tests use synthetic frames and disposable profiles; they verify rendering, geometry, interaction, cancellation and export, not actual sensor resolution, focus, lighting or physical-device performance. Image quality remains limited by camera hardware and real scene conditions.
