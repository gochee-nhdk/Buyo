import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  animateInlineTextExit,
  getInlineTextFrameGeometry,
  getInlineTextToolbarGeometry,
  INLINE_TEXT_TOOLBAR_SIZE,
  updateInlineTextEmptyChrome,
} from './inlineTextPresentation';
import { motionTokens } from '@/lib/motion';

describe('image editor independent text-entry chrome', () => {
  it('keeps hint and frame synchronized through Vietnamese composition, deletion and whitespace without modifying text', () => {
    const frame = { dataset: {} };
    const input = { dataset: {}, textContent: '' };
    for (const text of ['', 'Nh', 'Nhậ', 'Nhập văn bản tiếng Việt', ' ', '', 'đ']) {
      input.textContent = text;
      expect(updateInlineTextEmptyChrome(frame, input, text)).toBe(text === '');
      expect(frame.dataset).toEqual({ empty: String(text === '') });
      expect(input.dataset).toEqual(frame.dataset);
      expect(input.textContent).toBe(text);
    }
    expect(updateInlineTextEmptyChrome(null, null, '')).toBe(true);
  });

  it('keeps an empty hint screen-sized regardless of the selected annotation font', () => {
    for (const zoom of [0.5, 1, 2, 4]) {
      const base = {
        imageWidth: 1024,
        anchorX: 60,
        zoom,
        empty: true,
        fixedWidth: false,
        mobile: false,
      };
      const small = getInlineTextFrameGeometry({ ...base, textWidth: 32 });
      const huge = getInlineTextFrameGeometry({ ...base, textWidth: 4096 });
      expect(huge).toEqual(small);
      expect(small.width * zoom).toBeCloseTo(144, 0);
    }
  });

  it('preserves a fixed-width box even while its content is temporarily empty', () => {
    const base = { imageWidth: 1024, anchorX: 20, zoom: 1, fixedWidth: true, mobile: false, textWidth: 420 };
    expect(getInlineTextFrameGeometry({ ...base, empty: true })).toEqual(getInlineTextFrameGeometry({ ...base, empty: false }));
  });

  it('never allows render and typing width to spill out of tiny/near-edge images', () => {
    let tested = 0;
    for (const imageWidth of [24, 60, 180, 320, 1024]) {
      for (const anchorX of [-100, 0, imageWidth / 2, imageWidth + 100]) {
        for (const zoom of [0.5, 1, 2, 4]) {
          for (const empty of [true, false]) {
            const frame = getInlineTextFrameGeometry({
              imageWidth, anchorX, textWidth: 4096, zoom, empty, fixedWidth: false, mobile: imageWidth < 640,
            });
            expect(frame.width).toBeGreaterThan(0);
            expect(frame.left).toBeGreaterThanOrEqual(0);
            expect(frame.left + frame.width).toBeLessThanOrEqual(imageWidth);
            tested++;
          }
        }
      }
    }
    expect(tested).toBe(160);
  });

  it('anchors controls above a text box when possible and below at the top edge', () => {
    const base = {
      stageWidth: 800, stageHeight: 600, imageWidth: 800, imageHeight: 600,
      zoom: 1, panX: 0, panY: 0, boxLeft: 30, boxHeight: 40,
    };
    const above = getInlineTextToolbarGeometry({ ...base, boxTop: 200 });
    expect(above.top).toBe(-INLINE_TEXT_TOOLBAR_SIZE.height - INLINE_TEXT_TOOLBAR_SIZE.gap);
    const below = getInlineTextToolbarGeometry({ ...base, boxTop: 4 });
    expect(below.top).toBe(40 + INLINE_TEXT_TOOLBAR_SIZE.gap);
  });

  it('keeps toolbar hit region within stage while zoomed/panned/near edge', () => {
    let tested = 0;
    for (const stageWidth of [180, 320, 1280]) {
      for (const stageHeight of [180, 420]) {
        for (const zoom of [0.5, 1, 2, 4]) {
          for (const panX of [-500, 0, 500]) {
            const panY = -panX;
            for (const boxLeft of [0, stageWidth - 20]) {
              const args = { stageWidth, stageHeight, imageWidth: stageWidth, imageHeight: stageHeight, zoom, panX, panY, boxLeft, boxTop: stageHeight / 2, boxHeight: 125 };
              const toolbar = getInlineTextToolbarGeometry(args);
              const x = (stageWidth - args.imageWidth * zoom) / 2 + panX + (boxLeft + toolbar.left) * zoom;
              const y = (stageHeight - args.imageHeight * zoom) / 2 + panY + (args.boxTop + toolbar.top) * zoom;
              expect(x).toBeGreaterThanOrEqual(3.99);
              expect(x + INLINE_TEXT_TOOLBAR_SIZE.width).toBeLessThanOrEqual(stageWidth - 3.99);
              expect(y).toBeGreaterThanOrEqual(3.99);
              expect(y + INLINE_TEXT_TOOLBAR_SIZE.height).toBeLessThanOrEqual(stageHeight - 3.99);
              expect(toolbar.scale * zoom).toBe(1);
              tested++;
            }
          }
        }
      }
    }
    expect(tested).toBe(144);
  });
});

// Minimal isolated DOM contract: test real timeout/event lifecycle, not regex/source inspection.
function exitFixture() {
  const attributes = new Map<string, string>([['data-inline-text-editor', ''], ['id', 'input-root']]);
  const childAttrs = new Map([['contenteditable', 'true'], ['id', 'input'], ['tabindex', '0']]);
  const child = {
    removeAttribute: (name: string) => childAttrs.delete(name),
    setAttribute: (name: string, value: string) => childAttrs.set(name, value),
    hasAttribute: (name: string) => childAttrs.has(name),
  };
  let animationEnd: ((event: AnimationEvent) => void) | undefined;
  const ghost = {
    attributes,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    querySelectorAll: () => [child],
    classList: { add: vi.fn() },
    addEventListener: (_name: string, fn: typeof animationEnd) => { animationEnd = fn; },
    removeEventListener: vi.fn(),
    remove: vi.fn(),
  };
  const parent = { appendChild: vi.fn() };
  const original = { parentElement: parent, cloneNode: vi.fn(() => ghost) };
  const fireEnd = (target: unknown, animationName: string) => animationEnd?.({ target, animationName } as AnimationEvent);
  return { ghost, original, parent, childAttrs, fireEnd };
}

describe('text deletion visual lifecycle', () => {
  afterEach(() => vi.useRealTimers());

  it('creates only an inert aria-hidden ghost with all editable descendants disabled', () => {
    vi.useFakeTimers();
    const { ghost, original, parent, childAttrs, fireEnd } = exitFixture();
    const cleanup = animateInlineTextExit(original as unknown as HTMLElement, false);
    expect(cleanup).toBeTypeOf('function');
    expect(parent.appendChild).toHaveBeenCalledWith(ghost);
    expect(ghost.attributes.get('aria-hidden')).toBe('true');
    expect(ghost.attributes.has('inert')).toBe(true);
    expect(ghost.attributes.has('data-inline-text-editor')).toBe(false);
    expect(ghost.attributes.has('id')).toBe(false);
    expect(childAttrs.get('contenteditable')).toBe('false');
    expect(childAttrs.get('tabindex')).toBe('-1');
    fireEnd({}, 'appleInlineTextExit');
    expect(ghost.remove).not.toHaveBeenCalled();
    fireEnd(ghost, 'appleInlineTextExit');
    expect(ghost.remove).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(ghost.remove).toHaveBeenCalledTimes(1);
  });

  it('cleans up on timeout, cancellation/undo, and skips entirely in low-power motion', () => {
    vi.useFakeTimers();
    const first = exitFixture();
    animateInlineTextExit(first.original as unknown as HTMLElement, false);
    vi.advanceTimersByTime(motionTokens.duration.exit + 80);
    expect(first.ghost.remove).toHaveBeenCalledTimes(1);
    const second = exitFixture();
    const cleanup = animateInlineTextExit(second.original as unknown as HTMLElement, false);
    cleanup?.();
    vi.runAllTimers();
    expect(second.ghost.remove).toHaveBeenCalledTimes(1);
    const reduced = exitFixture();
    expect(animateInlineTextExit(reduced.original as unknown as HTMLElement, true)).toBeNull();
    expect(reduced.original.cloneNode).not.toHaveBeenCalled();
  });
});
