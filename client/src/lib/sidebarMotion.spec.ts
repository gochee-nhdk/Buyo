import { describe, expect, it, vi } from 'vitest';
import { createSidebarMotionController, sidebarMotionFrames, type SidebarMotionItem } from './sidebarMotion';
import { motionTokens } from './motion';

const geo = (key: string, left: number, width: number, extra: Partial<SidebarMotionItem> = {}): SidebarMotionItem => ({
  key, left, top: 30, width, height: 80, ...extra,
});

describe('sidebar disclosure geometry', () => {
  it('keeps text and content unscaled while the background stretches from the current visual width', () => {
    const before = geo('surface', 0, 156);
    const after = geo('surface', 0, 72, { scaleSurface: true });
    expect(sidebarMotionFrames(before, after)).toEqual([
      { translate: '0px 0px', scale: `${156 / 72} 1` }, { translate: '0px 0px', scale: '1 1' },
    ]);
    const editor = sidebarMotionFrames(geo('editor', 156, 900), geo('editor', 72, 1100));
    expect(editor).toEqual([{ translate: '84px 0px' }, { translate: '0px 0px' }]);
    expect(editor?.every(frame => !('scale' in frame) && !('width' in frame) && !('marginLeft' in frame))).toBe(true);
  });

  it('uses the rendered intermediate position when reversing instead of replaying the endpoint', () => {
    const towardOpen = sidebarMotionFrames(geo('panel', -136, 288), geo('panel', 0, 288));
    const reverse = sidebarMotionFrames(geo('panel', -92, 288), geo('panel', -288, 288));
    expect(towardOpen?.[0].translate).toBe('-136px 0px');
    expect(reverse?.[0].translate).toBe('196px 0px');
    expect(sidebarMotionFrames(undefined, geo('panel', 0, 288, { enterFromLeft: true }))?.[0].translate).toBe('-288px 0px');
    expect(sidebarMotionFrames(undefined, geo('scrim', 0, 400, { opacity: 1 }))?.[0]).toEqual({ translate: '0px 0px', opacity: 0 });
    expect(sidebarMotionFrames(geo('panel', 0, 288), geo('panel', 0, 288))).toBeNull();
  });

  it('corrects translations for a scaled parent and skips a hidden target', () => {
    expect(sidebarMotionFrames(geo('panel', 10, 200), geo('panel', 110, 200, { localScaleX: 0.5 }))?.[0].translate).toBe('-200px 0px');
    expect(sidebarMotionFrames(geo('panel', 0, 288), geo('panel', 0, 0))).toBeNull();
  });
});

function target(key: string, initialLeft: number, initialWidth: number, scaleSurface = false) {
  let left = initialLeft;
  let width = initialWidth;
  const animations: Array<{ cancel: ReturnType<typeof vi.fn>; onfinish: null | (()=>void); oncancel: null | (()=>void) }> = [];
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => {
    const animation = { cancel: vi.fn(), onfinish: null, oncancel: null };
    animations.push(animation);
    return animation;
  });
  const getBoundingClientRect = vi.fn(() => ({ left, top: 0, width, height: 60 }));
  const node = { dataset: { sidebarMotionKey: key, sidebarMotionSurface: String(scaleSurface) }, animate, getBoundingClientRect };
  return { node, animate, animations, getBoundingClientRect, set(value: number, nextWidth = width) { left = value; width = nextWidth; } };
}
function makeRoot(...items: ReturnType<typeof target>[]) {
  return {
    getBoundingClientRect: () => ({ width: 1000, height: 700 }), offsetWidth: 1000, offsetHeight: 700,
    children: items.map(item => item.node),
  } as unknown as HTMLElement;
}

describe('bounded FLIP controller', () => {
  it('captures visible in-flight geometry, cancels old effect and animates exactly one new translation', () => {
    const editor = target('editor', 72, 928);
    const root = makeRoot(editor);
    const controller = createSidebarMotionController();
    controller.capture(root);
    editor.set(228, 772);
    controller.play(root, false);
    expect(editor.animate).toHaveBeenCalledTimes(1);
    expect(editor.animate.mock.calls[0][0][0].translate).toBe('-156px 0px');
    expect(editor.animate.mock.calls[0][1].duration).toBe(motionTokens.duration.sidebar);
    expect(editor.getBoundingClientRect).toHaveBeenCalledTimes(2);

    // Mid-flight the visible left edge is 150, neither endpoint.
    editor.set(150, 772);
    controller.capture(root);
    editor.set(72, 928);
    controller.play(root, false);
    expect(editor.animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(editor.animate).toHaveBeenCalledTimes(2);
    expect(editor.animate.mock.calls[1][0][0].translate).toBe('78px 0px');
    expect(editor.getBoundingClientRect).toHaveBeenCalledTimes(4);
    controller.cancel();
    expect(editor.animations[1].cancel).toHaveBeenCalledTimes(1);
  });

  it('does not query table/editor descendants during a disclosure', () => {
    const editor = target('editor', 72, 928);
    const sidebar = target('toggle', 20, 32);
    const hugeWorkspaceQuery = vi.fn(() => { throw new Error('must not scan the workspace'); });
    const scopedQuery = vi.fn(() => [sidebar.node]);
    const root = {
      offsetWidth: 1000, offsetHeight: 700,
      getBoundingClientRect: () => ({ width: 1000, height: 700 }),
      children: [
        { ...editor.node, querySelectorAll: hugeWorkspaceQuery },
        { dataset: { sidebarMotionScope: 'true' }, querySelectorAll: scopedQuery },
      ],
    } as unknown as HTMLElement;
    const controller = createSidebarMotionController();
    controller.capture(root);
    editor.set(228);
    sidebar.set(180);
    controller.play(root, false);
    expect(hugeWorkspaceQuery).not.toHaveBeenCalled();
    expect(scopedQuery).toHaveBeenCalledTimes(2);
    expect(editor.animate).toHaveBeenCalledTimes(1);
    expect(sidebar.animate).toHaveBeenCalledTimes(1);
  });

  it('skips motion under reduced policy and cancels an active animation without extra layout reads', () => {
    const editor = target('editor', 0, 600);
    const root = makeRoot(editor);
    const controller = createSidebarMotionController();
    controller.capture(root);
    editor.set(288);
    controller.play(root, false);
    controller.play(root, true);
    expect(editor.animations[0].cancel).toHaveBeenCalledTimes(1);
    const reads = editor.getBoundingClientRect.mock.calls.length;
    controller.capture(root);
    editor.set(0);
    controller.play(root, true);
    expect(editor.animate).toHaveBeenCalledTimes(1);
    expect(editor.getBoundingClientRect).toHaveBeenCalledTimes(reads + 1);
  });
});
