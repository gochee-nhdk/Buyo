import { motionTokens } from './motion';

/**
 * FM Workspace — Unified Apple HIG Solid-Surface Design & Motion Tokens (Single Source of Truth)
 * -----------------------------------------------------------------------------------------------
 * Latest Apple HIG — Solid Surface Elevation Edition (Zero Liquid Glass, Zero backdrop-filter).
 * Mirrors CSS custom properties in `src/index.css` and Tailwind theme extensions
 * in `tailwind.config.ts`. Always reference these tokens instead of scattering
 * raw hex values, arbitrary radii, magic z-index numbers, or ad-hoc durations.
 */

export const colorTokens = {
  text: {
    primary: 'var(--fm-text-primary)',
    secondary: 'var(--fm-text-secondary)',
    tertiary: 'var(--fm-text-tertiary)',
  },
  surface: {
    canvas: 'var(--background)',
    primary: 'var(--fm-surface-card)',
    card: 'var(--fm-surface-card)',
    elevated: 'var(--surface-elevated)',
    modal: 'var(--fm-surface-modal)',
    muted: 'var(--muted)',
  },
  border: {
    hairline: 'var(--fm-border-hairline)',
    strong: 'var(--fm-border-strong)',
    separator: 'var(--macos-separator)',
  },
  semantic: {
    accent: 'var(--fm-accent)',
    accentHover: 'var(--fm-accent-hover)',
    success: 'var(--fm-success)',
    warning: 'var(--fm-warning)',
    danger: 'var(--fm-danger)',
    info: 'var(--fm-info)',
    focusRing: 'var(--fm-focus-ring)',
  },
} as const;

/** Solid-surface Apple elevation tiers (Zero Liquid Glass, Zero blur, static lightweight shadows) */
export const elevationTokens = {
  canvas: 'var(--background)',
  surface: 'var(--fm-surface-card)',
  elevated: 'var(--surface-elevated)',
  modal: 'var(--fm-surface-modal)',
  scrim: 'var(--fm-scrim)',
  shadow: {
    xs: 'var(--fm-shadow-xs)',
    sm: 'var(--fm-shadow-sm)',
    md: 'var(--fm-shadow-md)',
    modal: 'var(--fm-shadow-modal)',
  },
} as const;

/** Strict 4px / 8px Apple spatial grid (px) */
export const spacingTokens = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  11: 44, // Apple HIG minimum touch target (44x44px)
  12: 48,
  touchTargetMin: 44,
} as const;

/** Concentric Apple HIG border-radius hierarchy (outerRadius = innerRadius + padding) */
export const radiusTokens = {
  xs: 4,
  sm: 8,
  control: 12,
  card: 16,
  panel: 18,
  surface: 20,
  modal: 24,
  window: 28,
  pill: 9999,
} as const;

/** Semantic Apple HIG typography hierarchy */
export const typographyTokens = {
  display: { size: '26px', lineHeight: '1.23', weight: 700, tracking: '-0.015em' },
  heading: { size: '17px', lineHeight: '1.29', weight: 600, tracking: '-0.012em' },
  title: { size: '15px', lineHeight: '1.33', weight: 600, tracking: '-0.01em' },
  body: { size: '13px', lineHeight: '1.46', weight: 400, tracking: '-0.005em' },
  label: { size: '12px', lineHeight: '1.38', weight: 600, tracking: '-0.006em' },
  caption: { size: '11px', lineHeight: '1.36', weight: 500, tracking: '0.004em' },
  footnote: { size: '10px', lineHeight: '1.35', weight: 500, tracking: '0.01em' },
} as const;

/** Cross-device, Cross-OS & Cross-Browser ergonomics invariants */
export const crossPlatformTokens = {
  mobileInputMinFontPx: 16, // Prevents involuntary iOS Safari auto-zoom
  touchTargetMinPx: 44,     // Apple HIG / WCAG touch target floor
  viewportHeight: '100dvh', // Avoids iOS/Android URL bar clipping
} as const;

/** Unified overlay & surface z-index stacking contract */
export const zIndexTokens = {
  base: 0,
  sticky: 25,
  header: 40,
  dropdown: 60,
  shellOverlay: 9980,
  quickNoteBackdrop: 9989,
  quickNote: 9990,
  drawer: 9995,
  spotlight: 10000,
  quickNoteSubmodal: 10002,
  modal: 10005,
  liveText: 10010,
  modalNested: 10020,
  imageEditor: 10040,
  dialog: 10050,
  picker: 10060,
  errorBoundary: 10070,
  snipping: 11000,
  toast: 99999,
  lockScreen: 999999,
} as const;

export const designTokens = {
  color: colorTokens,
  elevation: elevationTokens,
  spacing: spacingTokens,
  radius: radiusTokens,
  typography: typographyTokens,
  crossPlatform: crossPlatformTokens,
  zIndex: zIndexTokens,
  motion: motionTokens,
} as const;

export { motionTokens };
