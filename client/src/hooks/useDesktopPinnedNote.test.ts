import assert from 'node:assert';
import {
  DESKTOP_PIP_DEFAULT_HEIGHT,
  DESKTOP_PIP_DEFAULT_WIDTH,
  isDocumentPipSupported,
  isPinnedNoteLocked,
  useDesktopPinnedNoteStore,
} from './useDesktopPinnedNote';

console.log('=== DESKTOP PINNED NOTE (DOCUMENT PIP) TESTS ===');

// 1. Feature detection (supported vs unsupported)
{
  assert.strictEqual(isDocumentPipSupported(undefined), false, 'undefined window -> unsupported');
  assert.strictEqual(isDocumentPipSupported({} as Window), false, 'window without documentPictureInPicture -> unsupported');
  assert.strictEqual(
    isDocumentPipSupported({ documentPictureInPicture: {} } as unknown as Window),
    false,
    'missing requestWindow -> unsupported'
  );
  assert.strictEqual(
    isDocumentPipSupported({
      documentPictureInPicture: { requestWindow: async () => ({} as Window) },
    } as unknown as Window),
    true,
    'valid documentPictureInPicture.requestWindow -> supported'
  );
  console.log('[PASS] 1. Feature detection accurately distinguishes supported vs unsupported browsers');
}

// 2. Locked note protection behavior
{
  assert.strictEqual(isPinnedNoteLocked({ id: 'n1', isLocked: true }, []), true);
  assert.strictEqual(isPinnedNoteLocked({ id: 'n1', isLocked: true }, ['n2']), true);
  assert.strictEqual(isPinnedNoteLocked({ id: 'n1', isLocked: true }, ['n1']), false);
  assert.strictEqual(isPinnedNoteLocked({ id: 'n1', isLocked: false }, []), false);
  assert.strictEqual(isPinnedNoteLocked(null, []), false);
  console.log('[PASS] 2. Locked note shield protects locked notes unless explicitly unlocked in memory');
}

// 3. Full lifecycle: pinNoteToDesktop -> requestWindow dimensions -> reuse -> pagehide cleanup + MutationObserver disconnect
{
  let requestedOptions: Record<string, unknown> | null = null;
  let observerDisconnected = false;
  let flushCalls = 0;
  let focusCalls = 0;
  let closeCalls = 0;
  const pipListeners = new Map<string, Set<() => void>>();
  const mainListeners = new Map<string, Set<() => void>>();

  const makeMockElement = (tag = 'div') => {
    const attrs = new Map<string, string>();
    const children: unknown[] = [];
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      rel: '',
      href: '',
      style: {} as Record<string, string>,
      children,
      appendChild(child: unknown) {
        children.push(child);
        return child;
      },
      get attributes() {
        return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }));
      },
      hasAttribute(name: string) {
        return attrs.has(name);
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null;
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
      querySelectorAll() {
        return [];
      },
    };
  };

  const mockPipDoc = {
    title: '',
    head: makeMockElement('head'),
    body: makeMockElement('body'),
    documentElement: makeMockElement('html'),
    createElement: (tag: string) => makeMockElement(tag),
  };

  const mockPipWin = {
    closed: false,
    document: mockPipDoc,
    focus() {
      focusCalls += 1;
    },
    close() {
      closeCalls += 1;
      mockPipWin.closed = true;
    },
    addEventListener(type: string, cb: () => void) {
      if (!pipListeners.has(type)) pipListeners.set(type, new Set());
      pipListeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: () => void) {
      pipListeners.get(type)?.delete(cb);
    },
  };

  const sourceRoot = makeMockElement('html');
  sourceRoot.className = 'dark';
  sourceRoot.setAttribute('data-theme', 'dark');

  const mockSourceDoc = {
    styleSheets: [{ cssRules: [{ cssText: 'body { color: #fff; }' }], href: null }],
    head: makeMockElement('head'),
    documentElement: sourceRoot,
  };

  const mockMainWin = {
    documentPictureInPicture: {
      window: null as unknown,
      requestWindow: async (opts?: Record<string, unknown>) => {
        requestedOptions = opts || null;
        mockMainWin.documentPictureInPicture.window = mockPipWin;
        return mockPipWin as unknown as Window;
      },
    },
    focus() {},
    addEventListener(type: string, cb: () => void) {
      if (!mainListeners.has(type)) mainListeners.set(type, new Set());
      mainListeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: () => void) {
      mainListeners.get(type)?.delete(cb);
    },
  };

  class MockMutationObserver {
    observe() {}
    disconnect() {
      observerDisconnected = true;
    }
  }

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevObserver = (globalThis as Record<string, unknown>).MutationObserver;

  (globalThis as Record<string, unknown>).window = mockMainWin;
  (globalThis as Record<string, unknown>).document = mockSourceDoc;
  (globalThis as Record<string, unknown>).MutationObserver = MockMutationObserver;

  try {
    const store = useDesktopPinnedNoteStore.getState();
    store.registerFlushHandler(() => {
      flushCalls += 1;
    });

    const ok = await store.pinNoteToDesktop('note-alpha');
    assert.strictEqual(ok, true, 'pinNoteToDesktop should resolve true on supported browser');
    assert.deepStrictEqual(requestedOptions, {
      width: DESKTOP_PIP_DEFAULT_WIDTH,
      height: DESKTOP_PIP_DEFAULT_HEIGHT,
      preferInitialWindowPlacement: true,
    });
    assert.strictEqual(useDesktopPinnedNoteStore.getState().pinnedNoteId, 'note-alpha');
    assert.strictEqual(useDesktopPinnedNoteStore.getState().pipWindow, mockPipWin as unknown as Window);
    assert.strictEqual(mockPipDoc.documentElement.className, 'dark', 'dark theme class synced to PiP root');
    assert.strictEqual(mockPipDoc.documentElement.getAttribute('data-theme'), 'dark', 'data-theme synced to PiP root');
    assert.strictEqual(mockPipDoc.head.children.length, 1, 'active CSS rules copied into PiP head');

    // Pinning a second note reuses the open PiP window, flushes pending edits, and focuses it
    const reused = await useDesktopPinnedNoteStore.getState().pinNoteToDesktop('note-beta');
    assert.strictEqual(reused, true);
    assert.strictEqual(useDesktopPinnedNoteStore.getState().pinnedNoteId, 'note-beta');
    assert.strictEqual(focusCalls, 1, 'existing PiP window should be focused on note switch');
    assert.strictEqual(flushCalls, 1, 'pending edits should flush before switching pinned note');

    // Triggering pagehide flushes edits, disconnects observer, and clears store state
    for (const cb of Array.from(pipListeners.get('pagehide') || [])) {
      cb();
    }
    assert.strictEqual(flushCalls, 2, 'pagehide should flush pending edits');
    assert.strictEqual(observerDisconnected, true, 'pagehide should disconnect theme MutationObserver');
    assert.strictEqual(useDesktopPinnedNoteStore.getState().pinnedNoteId, null);
    assert.strictEqual(useDesktopPinnedNoteStore.getState().pipWindow, null);
    assert.strictEqual(closeCalls, 0, 'pagehide itself does not need to call close()');
  } finally {
    useDesktopPinnedNoteStore.getState().registerFlushHandler(null);
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).MutationObserver = prevObserver;
  }

  console.log('[PASS] 3. pinNoteToDesktop lifecycle, theme/CSS sync, reuse, and pagehide cleanup verified');
}

console.log('ALL DESKTOP PINNED NOTE TESTS PASSED');
